/** Real photo if the dorm supplied one (resources.photo_url), otherwise an honest empty slot. */
export function SpotPhoto({ name, url, className = '' }: { name: string; url?: string | null; className?: string }) {
  return (
    <div className={`photo ${className}`}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={name} loading="lazy" />
      ) : (
        <div className="photo-empty" aria-hidden="true"><span>{name.charAt(0)}</span><small>photo soon</small></div>
      )}
    </div>
  );
}
