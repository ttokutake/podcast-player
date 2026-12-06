module playlist_completion

sig Episode {}

sig State {
  queue: seq Episode,
  selected: lone Episode,
  played, cached: set Episode,
  latest: set Episode
}

pred wellFormed[s: State] {
  all e: Episode | lone s.queue.e
  s.selected in Int.(s.queue)
  Int.(s.queue) in s.cached
  no s.played & s.latest
}

pred complete[prior, result: State] {
  some prior.selected
  let index = prior.queue.(prior.selected) {
    result.queue = { i: Int, e: Episode |
      (sum[i] < sum[index] and i->e in prior.queue) or
      (sum[i] >= sum[index] and add[sum[i], 1]->e in prior.queue)
    }
    result.selected = add[sum[index], 1].(prior.queue)
  }
  result.played = prior.played + prior.selected
  result.cached = prior.cached - prior.selected
  result.latest = prior.latest - prior.selected
}

assert CompletionUpdatesEveryView {
  all prior, result: State |
    wellFormed[prior] and complete[prior, result] implies {
      wellFormed[result]
      prior.selected in result.played
      prior.selected not in result.latest + result.cached + Int.(result.queue)
      Int.(result.queue) = Int.(prior.queue) - prior.selected
    }
}

assert CompletionPreservesOrderAndAdvances {
  all prior, result: State |
    wellFormed[prior] and complete[prior, result] implies {
      all disj first, second: Int.(result.queue) | {
        sum[result.queue.first] < sum[result.queue.second] iff
          sum[prior.queue.first] < sum[prior.queue.second]
      }
      let oldIndex = prior.queue.(prior.selected) |
        result.selected = oldIndex.(result.queue)
    }
}

pred completeFromMiddle {
  some disj prior, result: State |
    wellFormed[prior] and complete[prior, result] and
    some prior.selected and prior.selected not in 0.(prior.queue) and
    some result.selected
}

pred completeLast {
  some disj prior, result: State |
    wellFormed[prior] and complete[prior, result] and
    some Int.(result.queue) and no result.selected
}

check CompletionUpdatesEveryView for 5 but exactly 2 State, 5 Int, 5 seq expect 0
check CompletionPreservesOrderAndAdvances for 5 but exactly 2 State, 5 Int, 5 seq expect 0
run completeFromMiddle for 5 but exactly 2 State, 5 Int, 5 seq expect 1
run completeLast for 5 but exactly 2 State, 5 Int, 5 seq expect 1
