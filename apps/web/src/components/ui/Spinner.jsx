import React from "react";
import { Loader2 } from "lucide-react";

const SIZES = {
  sm: "w-3.5 h-3.5",
  md: "w-4 h-4",
  lg: "w-5 h-5",
};

export function Spinner({ size = "md", className = "" }) {
  return (
    <Loader2
      className={`${SIZES[size] || SIZES.md} animate-spin text-[var(--text-muted)] ${className}`}
    />
  );
}

export default Spinner;
