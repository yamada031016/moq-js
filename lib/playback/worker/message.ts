import { SubgroupHeader } from "../../transport/objects"
import { RingShared } from "../../common/ring"

export interface Config {
	audio?: ConfigAudio
	video?: ConfigVideo
}

export interface ConfigAudio {
	channels: number
	sampleRate: number

	ring: RingShared
}

export interface ConfigVideo {
	canvas: OffscreenCanvas
}

export interface Init {
	name: string // name of the init object
	data: Uint8Array
}

export interface Segment {
	init: string // name of the init object
	kind: "audio" | "video"
	header: SubgroupHeader
	buffer: Uint8Array
	stream: ReadableStream<Uint8Array>
}

/*
export interface Play {
	// Start playback once the minimum buffer size has been reached.
	minBuffer: number
}

export interface Seek {
	timestamp: number
}
*/

// Sent periodically with the current timeline info.
export interface Timeline {
	// The current playback position
	timestamp?: number

	// Audio specific information
	audio: TimelineAudio

	// Video specific information
	video: TimelineVideo
}

export interface TimelineAudio {
	buffer: Range[]
}

export interface TimelineVideo {
	buffer: Range[]
}

export interface Range {
	start: number
	end: number
}

// Used to validate that only the correct messages can be sent.

// Any top level messages that can be sent to the worker.
export interface ToWorker {
	// Sent to configure on startup.
	config?: Config

	// Sent on each init/data stream
	init?: Init
	segment?: Segment
	play?: boolean

	/*
	// Sent to control playback
	play?: Play
	seek?: Seek
	*/
}

// Any top-level messages that can be sent from the worker.
export interface FromWorker {
	// Sent back to the main thread regularly to update the UI
	timeline?: Timeline

	// QoE instrumentation: video render/decode counters sampled in the worker.
	// The main thread (Player) re-emits these as a "stats" event so the page's
	// MetricsCollector can derive stall, frame-drop rate, and startup for the
	// WebCodecs/canvas player (which has no <video>/SourceBuffer to observe).
	videoStats?: VideoStats
}

export interface VideoStats {
	framesDecoded: number // frames emitted by VideoDecoder
	framesRendered: number // frames actually painted to the canvas
	framesDropped: number // decoder errors + frames skipped before decode
	lastRenderWall: number // Date.now() of the last drawImage (0 if none yet)
	firstRenderWall: number // Date.now() of the first painted frame (0 if none)
	lastFrameTimestamp: number // presentation timestamp of last painted frame (media time)
	decodeQueueSize: number // VideoDecoder backlog
	lastPrftMs: number // capture wall-clock (Unix ms) from the latest video PRFT box (0 if none)
	lastPrftWall: number // local arrival wall-clock (Date.now) when that PRFT fragment was read (0 if none)
	wall: number // Date.now() when this sample was taken
}

/*
interface ToWorklet {
	config?: Audio.Config
}

*/
