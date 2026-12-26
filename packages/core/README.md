# @thebookingkit/core

Framework-agnostic scheduling math engine for building booking systems.

[![npm version](https://img.shields.io/npm/v/@thebookingkit/core)](https://www.npmjs.com/package/@thebookingkit/core)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue)](https://www.typescriptlang.org/)

Part of [The Booking Kit](https://docs.thebookingkit.dev) — The Headless Booking Primitive.

## Install

```bash
npm install @thebookingkit/core
```

## Quick Start

```ts
import { getAvailableSlots, isSlotAvailable, type AvailabilityRuleInput } from "@thebookingkit/core";

// Mon-Fri, 9 to 5 in New York
const rules: AvailabilityRuleInput[] = [
  {
    rrule: "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
    startTime: "09:00",
    endTime: "17:00",
    timezone: "America/New_York",
  },
];

const slots = getAvailableSlots(
  rules,
  [], // overrides
  [], // existing bookings
  { start: new Date("2030-03-11"), end: new Date("2030-03-12") }, // Monday and Tuesday
  "America/New_York", // customer's timezone
  { duration: 30, bufferBefore: 5, bufferAfter: 5 },
);
// => [{ startTime: "2030-03-11T13:00:00.000Z", endTime, localStart, localEnd }, ...]

// Check again on the server before you save the booking
const check = isSlotAvailable(
  rules,
  [],
  [],
  new Date(slots[0].startTime),
  new Date(slots[0].endTime),
  5,
  5,
);
// => { available: true }
```

## Key Features

- **Slot Engine** — `getAvailableSlots` and `isSlotAvailable` with buffer time and gradual slot release
- **Booking Limits** — Daily and weekly caps, minimum notice, and maximum days ahead with `filterSlotsByLimits`
- **Resources** — Slots, capacity, and assignment for tables, rooms, and courts
- **RRULE Parsing** — Expand recurring availability rules with iCalendar EXDATE support
- **Timezone Utilities** — UTC normalization, local conversion, offset calculation via `date-fns-tz`
- **Team Scheduling** — `getTeamSlots` with round-robin, collective, managed, and fixed strategies; `assignHost` balances by priority and weight
- **Recurring Bookings** — Generate occurrences, check series availability, cancel future occurrences
- **Seats / Group Bookings** — Seat availability computation, reservation validation, group event summaries
- **Walk-In Queue** — Wait time estimation, gap finding, queue management, analytics
- **Kiosk Mode** — Settings validation, break/block management, multi-provider resource views
- **Routing Forms** — Form validation, rule evaluation, response routing, analytics
- **Payments** — Deposits (fixed or percentage), cancellation policies, fee calculation, payment summaries, currency validation
- **Embeddable Widgets** — Config validation and embed snippet generation
- **No dependency on React or Node.js** — runs in browser, edge, and server environments. Uses `date-fns`, `date-fns-tz`, and `rrule`

## Documentation

[**Full Documentation**](https://docs.thebookingkit.dev/core-concepts/slot-engine/)

## License

MIT
