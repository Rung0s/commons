# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Residents of one dormitory (students, phone in hand, usually in the evening, in a hurry). A smaller group of moderators and one admin. Interface language is English for now; the residents are international.

## Product Purpose
Six shared spots can be booked in seconds and cancelled in seconds: Blue (turquoise room), TV, Cinema, Piano, Table Tennis, Table Football. The first question every resident asks is "is it free now, and if not, when?" and the second is "who has it?". Success: nobody walks to a locked or hogged room, and the same few people cannot own prime time every day.

## Positioning
Not a corporate room-booking tool. A dorm board: names are visible, joining is a link in the group chat, and enforcement is social (photo report to a moderator) rather than bureaucratic.

## Operating Context
Rules the user gave (binding): minimum people per spot: Blue 4, TV 2, Cinema 2, Table Tennis 2, Table Football 2, Piano 1. Prime time (evenings, weekends) must not be bookable every day by the same people. If a spot is still free shortly before, anyone may book it (walk-up), especially Cinema and TV. Cinema is for watching, not for just talking. Quick to book, quick to cancel, not strict. People who do not follow the rules are reported with a photo and the booking time. The people using a room are visible; others join through a shared link.

## Capabilities and Constraints
Next.js App Router, Supabase Postgres, server-authoritative booking engine (SQL functions). Prime-time window, weekly prime limit and walk-up window are policy values editable by an admin. Capacities and opening hours of the six spots are assumptions pending the dorm.

## Evidence on Hand
No real photos yet. The user will photograph the spots later: photo slots exist and must not be filled with fake imagery.

## Product Principles
- The answer to "free or taken, and by whom" is visible without a tap.
- Booking is one screen, no review step.
- Names are shown on purpose; privacy of anything else (email, room number) is not.
- Rules are explained at the moment they apply, in one sentence.

## Accessibility & Inclusion
Status never relies on colour alone. Touch targets 44px. Respect reduced motion.
