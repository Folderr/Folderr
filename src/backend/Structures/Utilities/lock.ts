/**
 * A fairly simple Mutex (Mutual-Exclusion) lock class
 * For nesting the Mutex you need to create a new Mutex class instance
 * As the default one is unable to be nested without deadlocking the entire application
 *
 * The watchdog never takes the lock back: the holder may still be in a transaction, and letting
 * anyone else in would bring the deadlock back. It only reports holds that run long
 */

/**
 * A hold that ran past `warnAfterMs`. Reported when it passes `warnAfterMs`, again if it is still
 * held at `criticalAfterMs`, and once more when it ends
 */
export interface SlowHold {
	/** What took the lock, e.g. "transaction(write)" or the start of the SQL */
	label: string;
	/** How long it had held the lock when this was reported */
	heldMs: number;
	/** How long it waited in the queue before getting the lock */
	waitedMs: number;
	/** "held": still holding the lock (it may be stuck). "released": finished, and this is its total */
	phase: "held" | "released";
	/** Whether the hold has passed `criticalAfterMs`. Use this rather than comparing `heldMs`:
	 * a timer can fire a fraction of a millisecond before `heldMs` reaches the threshold */
	critical: boolean;
}

export interface MutexOptions {
	/** Report holds longer than this. Default 1000ms */
	warnAfterMs?: number;
	/** Report holds still running after this, marked critical. Default 10000ms */
	criticalAfterMs?: number;
	onSlowHold?: (hold: SlowHold) => void;
}

export class Mutex {
	#last: Promise<unknown> = Promise.resolve();
	readonly #warnAfterMs: number;
	readonly #criticalAfterMs: number;
	readonly #onSlowHold?: (hold: SlowHold) => void;

	constructor(options: MutexOptions = {}) {
		this.#warnAfterMs = options.warnAfterMs ?? 1000;
		this.#criticalAfterMs = options.criticalAfterMs ?? 10_000;
		this.#onSlowHold = options.onSlowHold;
	}

	/** Waits for its turn, then returns the function that releases the lock. Releasing twice does nothing */
	async lock(label = "unlabelled"): Promise<() => void> {
		let unlock!: () => void;
		const next = new Promise<void>((resolve) => {
			unlock = resolve;
		});
		const turn = this.#last;
		this.#last = next;

		const queuedAt = performance.now();
		await turn;
		const acquiredAt = performance.now();
		const waitedMs = acquiredAt - queuedAt;

		let slow = false;
		let critical = false;
		const report = (phase: SlowHold["phase"]) => {
			this.#report({
				label,
				heldMs: performance.now() - acquiredAt,
				waitedMs,
				phase,
				critical,
			});
		};
		const watch = (afterMs: number, mark: () => void) => {
			if (!this.#onSlowHold) return undefined;
			const timer = setTimeout(() => {
				mark();
				report("held");
			}, afterMs);
			// A watchdog shouldn't keep the process alive on its own
			timer.unref();
			return timer;
		};
		const timers = [
			watch(this.#warnAfterMs, () => {
				slow = true;
			}),
			watch(this.#criticalAfterMs, () => {
				slow = true;
				critical = true;
			}),
		];

		let released = false;
		return () => {
			if (released) return;
			released = true;
			for (const timer of timers) clearTimeout(timer);
			unlock();
			if (slow) report("released");
		};
	}

	async exclusiveRun<T>(
		fn: () => T | Promise<T>,
		label?: string,
	): Promise<T> {
		const release = await this.lock(label);
		try {
			return await fn();
		} finally {
			release();
		}
	}

	// A reporter that throws inside a timer would be an uncaught exception, so it's contained here
	#report(hold: SlowHold) {
		try {
			this.#onSlowHold?.(hold);
		} catch (error: unknown) {
			console.error("Mutex: the slow-hold reporter threw", error);
		}
	}
}
