import type { SVGProps } from "react";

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
      <circle cx="8.5" cy="12" r="5.5" stroke="currentColor" strokeWidth={2.1} />
      <path
        d="M15.2 6.5v11M20.8 6.5v11"
        stroke="currentColor"
        strokeWidth={2.1}
        strokeLinecap="round"
      />
      <path
        d="M9.6 14.2 15.2 12h5.6"
        stroke="#FACC15"
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
