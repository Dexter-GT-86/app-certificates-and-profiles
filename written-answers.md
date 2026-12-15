# Written technical answers (Section 6)

> **Completed by the candidate alone, in their own words.**
> No AI was used for drafting, outlining, summarising, translating, rephrasing or proofreading any of it.
> The only AI involvement was mechanical: the candidate's finished text was pasted into this file verbatim, with no edits and no commentary on its substance.
> Section 6 of the briefing is an individual section.

## 1. Rolling deployment: renaming `users.display_name` to `users.full_name`

The reason why this release fails is combining rollback and schema in the same process, while the proposed users.full_name is introduced. Two versions of the app remain at the same time, and if we drop users.display_name, the old version can no longer find it, which causes an error (because the deleted data cannot be found). To avoid it, we should split the read and write steps into a certain order. First of all, add a new users.full_name column in the database, which can contain null, and the application does nothing. Then allow writing to both columns, reading only from the old column. Next, fill the new column from the old column while the value in the new column is null. After that, read from the new column. Last, drop the old column.

## 2. Stale write into a 60-second certificate cache

Reducing the TTL from 60s to 5s will not fix the problem, since the duration does not affect the logic error in the system. To redesign it, we need to assign an epoch number to each cached value, and the number must be monotonically increasing, so once a read starts after B's revocation completes, the system will see that the version number does not match and re-read from the source. Or we can simply abandon caching in the system.

## 3. Retry amplification on `A /report → B` and keeping unrelated endpoints alive

The reason why the system fails is that 50 workers and a 100 ms timeout can never handle 1,000 rps. When B gets slow, one request occupies a worker for 400 ms (because of 4 attempts and each attempt takes the full 100 ms), so the capacity drops from 2,500 rps to 125 rps, while the traffic is still 1,000 rps. The queue then grows at about 875 rps, which makes the latency unbounded.
Then the /report requests hold all the workers. Since the other endpoints share the same pool, they cannot even queue, and the health check times out too. The instance is removed and restarted, and the rest instances take more traffic, which makes the cascade.
The retries make it much worse. On A's side the service time is multiplied by 4, and on B's side the load is multiplied by 4 (1,000 rps becomes 4,000 rps, sent to a system that already needs 2 seconds for one request). And a timeout means the other side is already overloaded, so the retry is most harmful exactly when it is most active. Last, the system becomes a metastable failure, which cannot recover by itself even after the pressure is gone.
To avoid it, we should not try to make /report faster. Instead, we should keep the failure of /report inside itself and not let it affect other endpoints.（it is 1 hr already, don't have time to wirte more...）
