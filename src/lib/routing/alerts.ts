/**
 * The page's alerts for a flight that newly needs attention: a two-note chime at the volume the
 * member picks, and a tab title that flashes while the tab is in the background. Browser only.
 */

/** 0 (off) to 100. */
export type Volume = number;

export const DEFAULT_VOLUME: Volume = 60;

/**
 * Peak gain at 100. Loud on purpose: many members keep browser sound turned down, and the chime
 * has to be heard over a voice client. The old on/off switch played at 0.06.
 */
const MAX_GAIN = 0.9;

/** How long after a flight is first listed the chime plays. */
export const CHIME_DELAY_MS = 5000;

/** Where the volume is kept, per browser. */
export const VOLUME_KEY = 'ict:route:volume';
/** The old on/off switch's key: `off` there carries over as 0. */
const OLD_SOUND_KEY = 'ict:route:sound';

export function savedVolume(): Volume {
	const saved = Number(localStorage.getItem(VOLUME_KEY) ?? NaN);
	if (Number.isFinite(saved) && saved >= 0 && saved <= 100) return saved;
	return localStorage.getItem(OLD_SOUND_KEY) === 'off' ? 0 : DEFAULT_VOLUME;
}

export function saveVolume(volume: Volume) {
	localStorage.setItem(VOLUME_KEY, String(volume));
}

let audio: AudioContext | undefined;

function start() {
	audio ??= new AudioContext();
	void audio.resume();
}

/**
 * Browsers only let a page play sound after the member has pressed something on it, so the
 * audio starts on the first press and the chime is silent until then.
 */
export function unlockSound() {
	addEventListener('pointerdown', start, { once: true });
	addEventListener('keydown', start, { once: true });
}

/** Two notes, under half a second in all. Silent at 0. */
export function chime(volume: Volume) {
	// Squared, so the slider's low end is fine-grained and its top end loud.
	const peak = MAX_GAIN * (Math.min(Math.max(volume, 0), 100) / 100) ** 2;
	if (peak < 0.001) return;
	// Moving the slider is a press, so a preview can start the audio itself. Until the member
	// has pressed something, the browser keeps it suspended and nothing plays.
	start();
	void audio!.resume().then(() => play(peak));
}

function play(peak: number) {
	if (!audio || audio.state !== 'running') return;
	const at = audio.currentTime;
	[660, 880].forEach((frequency, i) => {
		const tone = audio!.createOscillator();
		const gain = audio!.createGain();
		// A triangle wave carries better than a sine through small speakers.
		tone.type = 'triangle';
		tone.frequency.value = frequency;
		const begin = at + i * 0.16;
		gain.gain.setValueAtTime(0.0001, begin);
		gain.gain.exponentialRampToValueAtTime(peak, begin + 0.02);
		gain.gain.exponentialRampToValueAtTime(0.0001, begin + 0.18);
		tone.connect(gain).connect(audio!.destination);
		tone.start(begin);
		tone.stop(begin + 0.19);
	});
}
