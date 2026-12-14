"use client";

import { useEffect, useState } from "react";
import { delayUntilDhakaMidnight, deliveryEstimates } from "@/lib/delivery-estimate";

export default function EstimatedDelivery() {
  // The server and initial hydration render the same placeholder. The browser's
  // current clock is read after hydration and again at each Dhaka midnight.
  const [dates, setDates] = useState<ReturnType<typeof deliveryEstimates> | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      setDates(deliveryEstimates(now));
      timer = setTimeout(refresh, delayUntilDhakaMidnight(now));
    };
    const onVisibility = () => { if (document.visibilityState === "visible") refresh(); };
    refresh();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  return (
    <section className="pdp-delivery" aria-labelledby="pdp-delivery-heading">
      <h2 id="pdp-delivery-heading">Estimated Delivery</h2>
      {([ ["Inside Dhaka", dates?.inside], ["Outside Dhaka", dates?.outside] ] as const).map(([location, date]) => (
        <div className="pdp-delivery-row" key={location}>
          <svg className="pdp-delivery-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>
          <div className="pdp-delivery-copy"><span>{location}</span><span>{date ? <>Get it by <strong>{date}</strong></> : "Calculating delivery date…"}</span></div>
        </div>
      ))}
    </section>
  );
}
