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
      <path
        d="M9 6.5 3.5 12 9 17.5M15 6.5l5.5 5.5-5.5 5.5"
        stroke="currentColor"
        strokeWidth={2.25}
        strokeLinecap="round"
        strokeLinejoin="miter"
      />
      <path d="M12 9l3 3-3 3-3-3z" fill="#14B8A6" />
    </svg>
  );
}
