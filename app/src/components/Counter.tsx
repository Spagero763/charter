import { animate } from "framer-motion";
import { useEffect, useRef, useState } from "react";

// Rolls a number from its previous value to the new one instead of snapping.
export default function Counter({ value, format, duration = 0.9 }: { value: number; format: (v: number) => string; duration?: number }) {
  const from = useRef(0);
  const [text, setText] = useState(() => format(value));

  useEffect(() => {
    const controls = animate(from.current, value, {
      duration,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => setText(format(v)),
    });
    from.current = value;
    return () => controls.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return <>{text}</>;
}
