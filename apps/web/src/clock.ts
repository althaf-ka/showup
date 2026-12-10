import { useEffect, useState } from "react";

export type ServerClock = { serverTime: number; receivedAt: number };

export function useServerNow(clock: ServerClock) {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const update = () => setTick(performance.now());
    const timer = window.setInterval(update, 250);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  return clock.serverTime + Math.max(0, tick - clock.receivedAt);
}
