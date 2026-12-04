import Link from 'next/link';
import { SECTIONS, TITLE, UPDATED } from '@/lib/status';

export const metadata = { title: 'About and status' };

export default function About() {
  return (
    <main id="main" className="mx-auto max-w-2xl px-5 py-10">
      <Link href="/" className="wordmark text-2xl">Commons</Link>
      <h1 className="mt-8 font-display text-5xl font-extrabold uppercase leading-[.92] md:text-6xl">{TITLE}</h1>
      <p className="muted mt-3 font-semibold">Updated {UPDATED}</p>
      {SECTIONS.map((s) => (
        <section key={s.h} className="mt-10">
          <h2 className="border-b-[1.5px] border-line-strong pb-1 font-display text-3xl font-extrabold uppercase">{s.h}</h2>
          {s.p?.map((t, i) => <p key={i} className="mt-3 text-lg leading-relaxed">{t}</p>)}
          {s.ul && <ul className="mt-3 grid gap-2.5 text-[1.05rem] leading-relaxed">{s.ul.map((t, i) => <li key={i} className="flex gap-3"><span aria-hidden="true" className="mt-2.5 h-2 w-2 shrink-0 bg-signal outline outline-1 outline-line-strong" /><span>{t.split(/(https:\/\/\S+)/).map((x, j) => x.startsWith('https://') ? <a key={j} className="link" href={x}>{x}</a> : x)}</span></li>)}</ul>}
        </section>
      ))}
      <p className="mt-12"><Link href="/" className="btn">Open the board</Link></p>
    </main>
  );
}
