import { Timeline } from "./timeline"

import * as Audio from "./audio"
import * as Video from "./video"

import * as MP4 from "../../media/mp4"
import * as Message from "./message"
import { asError } from "../../common/error"
import { Deferred } from "../../common/async"
import { SubgroupReader, Reader } from "../../transport/objects"

// QoE: extract the capture wall-clock from a PRFT box (ISO 14496-12 §8.16.5)
// inside a CMAF fragment. The relay's moq-pub fork writes one prft per
// fragment; reading it here (where the full payload is assembled) is reliable,
// unlike scanning raw WebTransport stream reads on the main thread. Returns the
// NTP timestamp as Unix ms, or null if no prft box is present.
const NTP_EPOCH_MS = 2_208_988_800_000
function scanPrftNtpMs(u8: Uint8Array): number | null {
	const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
	let off = 0
	while (off + 8 <= u8.byteLength) {
		let size = dv.getUint32(off)
		const isPrft = u8[off + 4] === 0x70 && u8[off + 5] === 0x72 && u8[off + 6] === 0x66 && u8[off + 7] === 0x74
		if (size === 1) {
			if (off + 16 > u8.byteLength) break
			size = Number(dv.getBigUint64(off + 8))
		}
		if (isPrft && off + 24 <= u8.byteLength) {
			const sec = dv.getUint32(off + 16) >>> 0
			const frac = dv.getUint32(off + 20) >>> 0
			const ms = sec * 1000 + (frac / 0x1_0000_0000) * 1000 - NTP_EPOCH_MS
			return ms > 0 ? ms : null
		}
		if (size < 8) break
		off += size
	}
	return null
}

class Worker {
	// Timeline receives samples, buffering them and choosing the timestamp to render.
	#timeline = new Timeline()

	// A map of init tracks.
	#inits = new Map<string, Deferred<Uint8Array>>()

	// Renderer requests samples, rendering video frames and emitting audio frames.
	#audio?: Audio.Renderer
	#video?: Video.Renderer

	on(e: MessageEvent) {
		const msg = e.data as Message.ToWorker
		// console.log("message: ", msg)

		if (msg.config) {
			this.#onConfig(msg.config)
		} else if (msg.init) {
			// TODO buffer the init segmnet so we don't hold the stream open.
			this.#onInit(msg.init)
		} else if (msg.segment) {
			this.#onSegment(msg.segment).catch(console.warn)
		} else if (msg.play === false) {
			this.#onPause(msg.play)
		} else if (msg.play === true) {
			this.#onPlay(msg.play)
		} else {
			throw new Error(`unknown message: + ${JSON.stringify(msg)}`)
		}
	}

	#onConfig(msg: Message.Config) {
		if (msg.audio) {
			this.#audio = new Audio.Renderer(msg.audio, this.#timeline.audio)
		}

		if (msg.video) {
			this.#video = new Video.Renderer(msg.video, this.#timeline.video)
		}
	}

	#onInit(msg: Message.Init) {
		let init = this.#inits.get(msg.name)
		if (!init) {
			init = new Deferred()
			this.#inits.set(msg.name, init)
		}

		init.resolve(msg.data)
	}

	async #onSegment(msg: Message.Segment) {
		let init = this.#inits.get(msg.init)
		if (!init) {
			init = new Deferred()
			this.#inits.set(msg.init, init)
		}

		// Create a new stream that we will use to decode.
		const container = new MP4.Parser(await init.promise)

		const timeline = msg.kind === "audio" ? this.#timeline.audio : this.#timeline.video
		const reader = new SubgroupReader(msg.header, new Reader(msg.buffer, msg.stream))

		// Create a queue that will contain each MP4 frame.
		const queue = new TransformStream<MP4.Frame>({})
		const segment = queue.writable.getWriter()

		// Add the segment to the timeline
		const segments = timeline.segments.getWriter()
		await segments.write({
			sequence: msg.header.group,
			frames: queue.readable,
		})
		segments.releaseLock()

		// Read each chunk, decoding the MP4 frames and adding them to the queue.
		for (;;) {
			const chunk = await reader.read()
			if (!chunk) {
				break
			}

			if (!(chunk.payload instanceof Uint8Array)) {
				throw new Error(`invalid payload: ${chunk.payload}`)
			}

			// QoE: capture the latest video PRFT (capture wall-clock) for E2E latency.
			// Stored on the worker global so the video Renderer can report it in videoStats.
			if (msg.kind === "video") {
				const prft = scanPrftNtpMs(chunk.payload)
				if (prft !== null) {
					const g = self as unknown as { __lastVideoPrftMs?: number; __lastVideoPrftWall?: number }
					g.__lastVideoPrftMs = prft // capture wall-clock (Unix ms)
					g.__lastVideoPrftWall = Date.now() // local arrival wall-clock
				}
			}

			const frames = container.decode(chunk.payload)
			for (const frame of frames) {
				await segment.write(frame)
			}
		}

		// We done.
		await segment.close()
	}

	#onPause(play: boolean) {
		if (this.#video && !play) {
			this.#video.pause()
		}
	}

	#onPlay(play: boolean) {
		if (this.#video && play) {
			this.#video.play()
		}
	}
}

// Pass all events to the worker
const worker = new Worker()
self.addEventListener("message", (msg) => {
	try {
		worker.on(msg)
	} catch (e) {
		const err = asError(e)
		console.warn("worker error:", err)
	}
})

// Validates this is an expected message
function _send(msg: Message.FromWorker) {
	postMessage(msg)
}
