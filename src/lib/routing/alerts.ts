/**
 * The page's alerts for a flight that newly needs attention: a short, quiet two-note chime, and
 * a tab title that flashes while the tab is in the background. Browser only.
 */

/** Where the sound setting is kept, per browser. */
export const SOUND_KEY = 'ict:route:sound';

export function soundOn(): boolean {
	return localStorage.getItem(SOUND_KEY) !== 'off';
}

export function setSound(on: boolean) {
	localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
}

let audio: AudioContext | undefined;

/**
 * Browsers only let a page play sound after the member has pressed something on it, so the
 * audio starts on the first press and the chime is silent until then.
 */
export function unlockSound() {
	const start = () => {
		audio ??= new AudioContext();
		void audio.resume();
	};
	addEventListener('pointerdown', start, { once: true });
	addEventListener('keydown', start, { once: true });
}

/** Two soft notes, a quarter of a second in all. */
export function chime() {
	if (!audio || audio.state !== 'running') return;
	const at = audio.currentTime;
	[660, 880].forEach((frequency, i) => {
		const tone = audio!.createOscillator();
		const gain = audio!.createGain();
		tone.type = 'sine';
		tone.frequency.value = frequency;
		const start = at + i * 0.12;
		gain.gain.setValueAtTime(0.0001, start);
		gain.gain.exponentialRampToValueAtTime(0.06, start + 0.02);
		gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);
		tone.connect(gain).connect(audio!.destination);
		tone.start(start);
		tone.stop(start + 0.13);
	});
}
