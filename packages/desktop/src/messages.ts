// Messages between the Electron main process and the forked telescope server.
export type ToServer =
  /** Stop all motion, stay connected (the computer is going to sleep). */
  | { type: 'halt' }
  /** Stop the telescope, disconnect and exit. */
  | { type: 'shutdown' };

export type FromServer =
  | { type: 'ready'; port: number }
  | { type: 'telescope'; connected: boolean }
  /** Reply to shutdown. ok = false: the stop could not be confirmed. */
  | { type: 'stopped'; ok: boolean };
