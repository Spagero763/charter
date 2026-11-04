import { motion } from "framer-motion";
import type { ReactNode } from "react";

export default function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "moss" | "ember" | "wax" }) {
  const color = tone === "moss" ? "text-moss" : tone === "ember" ? "text-ember" : tone === "wax" ? "text-wax" : "text-bone";
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="panel px-5 py-4">
      <div className="text-xs uppercase tracking-[0.14em] text-fog">{label}</div>
      <div className={`num mt-2 text-2xl ${color}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-fog">{hint}</div>}
    </motion.div>
  );
}
