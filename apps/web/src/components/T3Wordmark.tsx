import { DISTRIBUTION } from "@t3tools/shared/distribution";
import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 140 25" xmlns="http://www.w3.org/2000/svg">
      <text x="0" y="21" fill="currentColor" fontSize="25" fontWeight="650" fontFamily="sans-serif">
        {DISTRIBUTION.name}
      </text>
    </svg>
  );
}
