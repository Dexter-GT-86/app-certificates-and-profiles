# Written technical answers (Section 6)

> **This file must be completed by the candidate alone, in their own words.**
> No AI was used for any part of it — no drafting, outlining, summarising, translation, rephrasing or proofreading.
> Section 6 of the briefing is an individual section; the answers below are intentionally left blank so the candidate can write them without assistance.

## 1. Rolling deployment: renaming `users.display_name` to `users.full_name`

The reason why this release fails is combining rollback and schema in the same process, while the proposed users.full_name is introduced. Two versions of the app remain at the same time, and if we drop users.display_name, the old version can no longer find it, which causes an error (because the deleted data cannot be found). To avoid it, we should split the read and write steps into a certain order. First of all, add a new users.full_name column in the database, which can contain null, and the application does nothing. Then allow writing to both columns, reading only from the old column. Next, fill the new column from the old column while the value in the new column is null. After that, read from the new column. Last, drop the old column.

## 2. Stale write into a 60-second certificate cache

Reducing the TTL from 60s to 5s will not fix the problem, since the duration does not affect the logic error in the system. To redesign it, we need to assign an epoch number to each cached value, and the number must be monotonically increasing, so once a read starts after B's revocation completes, the system will see that the version number does not match and re-read from the source. Or we can simply abandon caching in the system.

## 3. Retry amplification on `A /report → B` and keeping unrelated endpoints alive

_(candidate answer — write here)_
