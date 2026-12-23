export interface Timer {
  target: number;
  readonly name: string;
  userInfo: number;
  readonly repeats: boolean;
  readonly interval: number;
  at: number;
  valid: boolean;
  /** The run loop that fires the timer once it is scheduled. */
  loop: number;
  /** The modes the timer is scheduled in, with the common modes listed one by one as well. */
  readonly modes: Set<string>;
  /** The calls of its method under way, on any thread; a run of the loop made there passes it over. */
  firing: number;
  /** How many seconds late the timer may fire; kept for the app, as timers here aim to be on time. */
  tolerance?: number;
}

export interface TimerOptions {
  readonly seconds: number;
  readonly target: number;
  readonly name: string;
  readonly userInfo: number;
  readonly repeats: boolean;
  readonly schedule: boolean;
  /** The first fire time; one interval from now when absent. */
  readonly at?: number;
}
