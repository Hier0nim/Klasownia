import type { SubscriptionOptions, Unsubscribe } from "../../../src/storage/index.ts";
export interface SubscriptionWait<T> {
  waitFor(predicate: (value: T, index: number) => boolean): Promise<T>;
  cleanup(): void;
  readonly values: readonly T[];
}

export function collectSubscription<T>(
  subscribe: (listener: (value: T) => void, options: SubscriptionOptions) => Unsubscribe,
): SubscriptionWait<T> {
  const values: T[] = [];
  interface Waiter {
    readonly predicate: (value: T, index: number) => boolean;
    readonly resolve: (value: T) => void;
    readonly reject: (error: Error) => void;
  }
  const waiters: Waiter[] = [];
  let active = true;
  let lastError: unknown;

  const unsubscribe = subscribe(
    (value) => {
      if (!active) {
        return;
      }
      const index = values.length;
      values.push(value);
      for (const waiter of [...waiters]) {
        if (waiter.predicate(value, index)) {
          const position = waiters.indexOf(waiter);
          if (position >= 0) {
            waiters.splice(position, 1);
          }
          waiter.resolve(value);
        }
      }
    },
    {
      onError: (error) => {
        lastError = error;
        for (const waiter of waiters.splice(0)) {
          waiter.reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
    },
  );

  return {
    values,
    waitFor(predicate) {
      for (let index = 0; index < values.length; index += 1) {
        const value = values[index] as T;
        if (predicate(value, index)) {
          return Promise.resolve(value);
        }
      }
      if (lastError !== undefined) {
        return Promise.reject(lastError);
      }
      return new Promise<T>((resolve, reject) => {
        if (!active) {
          reject(new Error("Subscription was cleaned up before the expected value."));
          return;
        }
        waiters.push({ predicate, resolve, reject });
      });
    },
    cleanup() {
      if (!active) {
        return;
      }
      active = false;
      for (const waiter of waiters.splice(0)) {
        waiter.reject(new Error("Subscription was cleaned up before the expected value."));
      }
      unsubscribe();
    },
  };
}
