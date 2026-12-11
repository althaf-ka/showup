import { useEffect, useState } from "react";

export type ServerClock = { serverTime: number; receivedAt: number };

export function useServerNow(clock: ServerClock | undefined, interval = 250) {
  const [tick, setTick] = useState(() => performance.now());

  useEffect(() => {
    const update = () => setTick(performance.now());
    const timer = window.setInterval(update, interval);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [interval]);

  return clock ? clock.serverTime + Math.max(0, tick - clock.receivedAt) : Date.now();
}
