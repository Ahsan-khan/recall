import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Recipe Studio',
  description: 'Your recipes, tidied up, and a planner for the week.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="site-name">
            Recipe Studio
          </Link>
          <nav aria-label="Main">
            <Link href="/">Recipes</Link>
            <Link href="/plan">Plan the week</Link>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
