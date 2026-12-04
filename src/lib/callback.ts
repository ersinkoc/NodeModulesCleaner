/**
 * Callbacks such as `onUnreadable` and progress callbacks are typed as returning
 * nothing, so a promise one returns is not awaited. Its rejection is logged
 * instead of becoming an unhandled rejection.
 */
export function handleCallbackResult(result: unknown): void {
  if (result instanceof Promise) {
    result.catch((error: unknown) => {
      console.error('[@oxog/nmc] Error in a callback:', error);
    });
  }
}
