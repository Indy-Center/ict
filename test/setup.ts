import '@testing-library/jest-dom/vitest';
import '@testing-library/svelte/vitest';
import { vi } from 'vitest';

// jsdom has no ResizeObserver, which Centerline's Table watches its width with and a flight's
// row measures the buttons after its line with. Nothing is ever measured here.
vi.stubGlobal(
	'ResizeObserver',
	class {
		observe() {}
		unobserve() {}
		disconnect() {}
	}
);
