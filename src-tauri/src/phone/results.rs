//! Calls by the ID the phone gave them: each runs once, and its answer is kept for a while so that a
//! phone that lost the connection can still ask for it.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};
use tokio::sync::watch;

pub(super) const KEPT_FOR: Duration = Duration::from_secs(600);
/// Shorter for calls that only read: a list of a large library is several MB, and can be asked for again.
pub(super) const READS_KEPT_FOR: Duration = Duration::from_secs(60);
const MOST_KEPT: usize = 100;
const MOST_RUNNING: usize = 16;

/// The answer as JSON, or why the call failed.
pub(super) type Answer = Result<String, String>;

pub(super) struct Done {
    pub(super) at: Instant,
    pub(super) answer: Answer,
}

/// `None` while the call runs.
pub(super) type Pending = watch::Receiver<Option<Arc<Done>>>;

pub(super) enum Started {
    /// The ID is known: the call is not run again.
    Known(Pending),
    /// To be run; its answer goes to the sender.
    New(watch::Sender<Option<Arc<Done>>>, Pending),
    Full,
}

struct Call {
    /// The token of the phone that made it, so no other one reads the answer.
    phone: String,
    id: String,
    /// How long the answer is kept once it is there.
    keep: Duration,
    done: Pending,
}

#[derive(Default)]
pub(super) struct Calls(Mutex<Vec<Call>>);

impl Calls {
    /// The calls that are still remembered at `now`.
    fn current(&self, now: Instant) -> MutexGuard<'_, Vec<Call>> {
        // Every change is a single push or retain, so a lock left by a panic is still good.
        let mut calls = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let finished = |call: &Call| call.done.borrow().as_ref().map(|done| done.at);
        calls.retain(|call| {
            !finished(call).is_some_and(|at| now.saturating_duration_since(at) >= call.keep)
        });
        let mut ends: Vec<Instant> = calls.iter().filter_map(finished).collect();
        if ends.len() > MOST_KEPT {
            ends.sort_unstable();
            let oldest_kept = ends[ends.len() - MOST_KEPT];
            calls.retain(|call| !finished(call).is_some_and(|at| at < oldest_kept));
        }
        calls
    }

    pub(super) fn find(&self, phone: &str, id: &str, now: Instant) -> Option<Pending> {
        let calls = self.current(now);
        let call = calls
            .iter()
            .find(|call| call.phone == phone && call.id == id);
        call.map(|call| call.done.clone())
    }

    /// Looks the ID up and takes it in one step, so a call sent twice at once runs once.
    pub(super) fn start(&self, phone: &str, id: &str, keep: Duration, now: Instant) -> Started {
        let mut calls = self.current(now);
        if let Some(call) = calls
            .iter()
            .find(|call| call.phone == phone && call.id == id)
        {
            return Started::Known(call.done.clone());
        }
        let running = calls.iter().filter(|call| call.done.borrow().is_none());
        if running.count() >= MOST_RUNNING {
            return Started::Full;
        }
        let (sender, done) = watch::channel(None);
        calls.push(Call {
            phone: phone.to_string(),
            id: id.to_string(),
            keep,
            done: done.clone(),
        });
        Started::New(sender, done)
    }

    /// For "Unpair all".
    pub(super) fn forget(&self) {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn finished(calls: &Calls, id: &str, at: Instant) {
        let Started::New(sender, _) = calls.start("phone", id, KEPT_FOR, at) else {
            panic!("{id} is known or refused");
        };
        sender.send_replace(Some(Arc::new(Done {
            at,
            answer: Ok(id.to_string()),
        })));
    }

    #[test]
    fn results_are_dropped_after_ten_minutes_and_above_a_hundred() {
        let calls = Calls::default();
        let start = Instant::now();
        let after = |seconds| start + Duration::from_secs(seconds);
        finished(&calls, "first", start);
        assert!(calls.find("phone", "first", after(599)).is_some());
        assert!(calls.find("phone", "first", after(600)).is_none());

        for i in 0..101 {
            finished(&calls, &i.to_string(), after(700 + i));
        }
        let now = after(900);
        assert!(calls.find("phone", "0", now).is_none());
        assert!(calls.find("phone", "1", now).is_some());
        assert!(calls.find("phone", "100", now).is_some());
    }

    #[test]
    fn results_of_reads_are_dropped_after_a_minute() {
        let calls = Calls::default();
        let start = Instant::now();
        let after = |seconds| start + Duration::from_secs(seconds);
        for (id, keep) in [("read", READS_KEPT_FOR), ("change", KEPT_FOR)] {
            let Started::New(sender, _) = calls.start("phone", id, keep, start) else {
                panic!("refused");
            };
            sender.send_replace(Some(Arc::new(Done {
                at: after(30),
                answer: Ok(String::new()),
            })));
        }
        assert!(calls.find("phone", "read", after(89)).is_some());
        assert!(calls.find("phone", "read", after(90)).is_none());
        assert!(calls.find("phone", "change", after(629)).is_some());
        assert!(calls.find("phone", "change", after(630)).is_none());
    }

    #[test]
    fn a_running_call_is_kept_however_long_it_takes() {
        let calls = Calls::default();
        let start = Instant::now();
        let Started::New(_sender, _) = calls.start("phone", "slow", KEPT_FOR, start) else {
            panic!("refused");
        };
        let later = start + Duration::from_secs(3600);
        assert!(matches!(
            calls.start("phone", "slow", KEPT_FOR, later),
            Started::Known(_)
        ));
    }
}
