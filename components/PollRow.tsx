import { ShareButton } from './ShareButton';
import { SubmitButton } from './SubmitButton';
import { firstName, who, type Poll } from '@/lib/board';
import { day, range } from '@/lib/time';
import { bookPollAction, cancelPollAction, joinPollAction, leavePollAction } from '@/app/actions';

export function PollRow({ w, uid }: { w: Poll; uid: string }) {
  const mine = w.creator_id === uid;
  const n = w.people.length;
  const enough = n >= w.min_people;
  return (
    <article className="grid gap-2 border-b border-line py-3 sm:grid-cols-[1fr_auto] sm:items-center" aria-label={w.title}>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2">
          <span className="chip">{w.kind === 'match' ? 'Match' : 'Movie'}</span>
          {w.status === 'booked' && <span className="chip chip-ok">Booked</span>}
          <span className="font-display text-2xl font-extrabold uppercase leading-none">{w.title}</span>
        </p>
        <p className="mt-1 font-semibold">{w.resource_name} · {day(w.start_at)} {range(w.start_at, w.end_at)}</p>
        <p className="muted text-sm">{n} in{w.status === 'open' && !enough ? `, needs ${w.min_people - n} more to book` : ''} · {who(w.people, n, 4)}{w.people.length ? '' : firstName('')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!w.i_am_in && <form action={joinPollAction}><input type="hidden" name="token" value={w.join_token} /><input type="hidden" name="back" value="/" /><SubmitButton className="btn btn-signal btn-sm" pending="…">I am in</SubmitButton></form>}
        {w.i_am_in && !mine && w.status === 'open' && <form action={leavePollAction}><input type="hidden" name="id" value={w.id} /><input type="hidden" name="back" value="/" /><SubmitButton className="btn btn-ghost btn-sm">Leave</SubmitButton></form>}
        {mine && w.status === 'open' && (
          <>
            {enough
              ? <form action={bookPollAction}><input type="hidden" name="id" value={w.id} /><input type="hidden" name="back" value="/" /><SubmitButton className="btn btn-sm" pending="Booking…">Book it</SubmitButton></form>
              : <button type="button" className="btn btn-sm" disabled>Needs {w.min_people - n} more</button>}
            <form action={cancelPollAction}><input type="hidden" name="id" value={w.id} /><input type="hidden" name="back" value="/" /><SubmitButton className="btn btn-danger btn-sm">Cancel</SubmitButton></form>
          </>
        )}
        <ShareButton path={`/watch/${w.join_token}`} text={`${w.kind === 'match' ? 'Match' : 'Movie'}: ${w.title}, ${w.resource_name} ${day(w.start_at)} ${range(w.start_at, w.end_at)}. Tap if you are in:`} label="Share" />
      </div>
    </article>
  );
}
