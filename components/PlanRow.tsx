import { ShareButton } from './ShareButton';
import { SubmitButton } from './SubmitButton';
import { firstName, who, type Plan } from '@/lib/board';
import { day, time } from '@/lib/time';
import { cancelPlanAction, joinPlanAction, leavePlanAction } from '@/app/actions';

export function PlanRow({ w, uid }: { w: Plan; uid: string }) {
  const mine = w.creator_id === uid;
  const when = w.starts_at ? `${day(w.starts_at)} ${time(w.starts_at)}` : 'Whenever suits';
  return (
    <article className="grid gap-2 border-b border-line py-3 sm:grid-cols-[1fr_auto] sm:items-center" aria-label={w.title}>
      <div className="min-w-0">
        <p className="font-display text-2xl font-extrabold uppercase leading-none">{w.title}</p>
        <p className="mt-1 font-semibold">{when}{w.place ? ` · ${w.place}` : ''} · <span className="muted">by {firstName(w.creator_name)}</span></p>
        {w.details && <p className="muted mt-0.5 text-sm">{w.details}</p>}
        <p className="muted text-sm">{w.people.length} in · {who(w.people, w.people.length, 4)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!w.i_am_in && <form action={joinPlanAction}><input type="hidden" name="token" value={w.join_token} /><input type="hidden" name="back" value="/#plans" /><SubmitButton className="btn btn-signal btn-sm" pending="…">I am in</SubmitButton></form>}
        {w.i_am_in && !mine && <form action={leavePlanAction}><input type="hidden" name="id" value={w.id} /><input type="hidden" name="back" value="/#plans" /><SubmitButton className="btn btn-ghost btn-sm">Leave</SubmitButton></form>}
        {mine && <form action={cancelPlanAction}><input type="hidden" name="id" value={w.id} /><input type="hidden" name="back" value="/#plans" /><SubmitButton className="btn btn-danger btn-sm">Cancel</SubmitButton></form>}
        <ShareButton path={`/plan/${w.join_token}`} text={`${firstName(w.creator_name)} wants to: ${w.title} (${when}${w.place ? ', ' + w.place : ''}). Tap if you are in:`} label="Share" />
      </div>
    </article>
  );
}
