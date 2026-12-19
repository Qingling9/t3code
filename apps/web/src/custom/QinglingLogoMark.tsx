import type { SVGProps } from "react";

const crownGold = "#FACC15";
const ringTeal = "#2DD4BF";

export function QinglingLogoMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path
        d="M7.5 6.8 6.8 3.2 9.4 5.8 11.4 2 13 5.8 16.4 3 15.2 7.2 19 5.5 16.8 9"
        fill={crownGold}
      />
      <circle cx="11.5" cy="13.8" r="6.6" stroke={ringTeal} strokeWidth={2.2} />
      <path
        d="M9.6 11v5.6M13.4 11v5.6"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      <path
        d="M9.6 13.8h2l-0.4 0.8h2.2"
        stroke={crownGold}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15.4 17.6 19.6 19.4 18.4 20.6 21.5 22"
        stroke={crownGold}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
