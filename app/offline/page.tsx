export const metadata = { title: 'Offline' };
export default function Offline() {
  return (
    <main id="main" className="mx-auto grid min-h-dvh max-w-md content-center gap-4 px-6">
      <h1 className="font-display text-3xl font-bold">You are offline</h1>
      <p className="muted">COMMONS needs a connection to show live availability and to confirm bookings. Nothing you tried while offline was booked. Reconnect and try again.</p>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- hard reload on purpose */}
      <a href="/" className="btn w-fit" data-allow-offline>Try again</a>
    </main>
  );
}
