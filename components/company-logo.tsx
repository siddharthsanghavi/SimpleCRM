'use client';

import { useState } from 'react';
import { logoSrc } from '@/lib/types';

/**
 * A company's logo from a link, or its initials when there is no link or the
 * image will not load. A plain <img>, not next/image: the point is that the
 * picture is never copied onto our servers.
 */
export function CompanyLogo({
  company,
  size = 32,
}: {
  company: { name: string; logo_url?: string | null; website?: string | null };
  size?: number;
}) {
  const src = logoSrc(company);
  const [broken, setBroken] = useState(false);
  const initials = company.name
    .replace(/\(.*?\)/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

  const box = { width: size, height: size };
  if (!src || broken) {
    return (
      <span
        aria-hidden
        style={{ ...box, fontSize: size * 0.38 }}
        className="inline-flex shrink-0 items-center justify-center rounded-md bg-black/[0.06] font-semibold text-black/45"
      >
        {initials || '?'}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      style={box}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      className="shrink-0 rounded-md bg-white object-contain"
    />
  );
}
