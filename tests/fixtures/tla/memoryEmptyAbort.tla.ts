// Traces: src/core/MemoryStore.ts:634-638
// Traces: src/core/MemoryStore.ts:701-707
// Traces: src/core/MemoryStore.ts:804-822

interface MemoryEmptyAbortState {
	phase: 'idle' | 'clearing' | 'committed' | 'rolledBack'
	cleared: 0 | 1 | 2
	aborted: 'no' | 'yes'
	abortedFlag: 'no' | 'yes'
	commitWhenAborted: 'no' | 'yes'
}

const state: MemoryEmptyAbortState = {
	phase: 'idle',
	cleared: 0,
	aborted: 'no',
	abortedFlag: 'no',
	commitWhenAborted: 'no',
}

export function beginClear(): void {
	if (state.phase !== 'idle') return
	state.phase = 'clearing'
}

export function clearFirstTable(): void {
	if (state.phase !== 'clearing' || state.cleared !== 0 || state.aborted === 'yes') return
	state.cleared = 1
}

export function abortMidClear(): void {
	if (state.phase !== 'clearing' || state.cleared !== 1 || state.aborted === 'yes') return
	state.aborted = 'yes'
	state.abortedFlag = 'yes'
}

export function finishClearLoop(): void {
	if (state.phase !== 'clearing' || state.cleared !== 1) return
	if (state.aborted === 'yes') return
	state.cleared = 2
}

export function commitClear(): void {
	if (state.phase !== 'clearing' || state.cleared !== 2) return
	state.phase = 'committed'
	state.commitWhenAborted = state.abortedFlag
}

export function rollbackClear(): void {
	if (state.phase !== 'clearing' || state.aborted !== 'yes') return
	state.phase = 'rolledBack'
	state.cleared = 0
}

export function noCommitWhenAbortedMidEmpty(): boolean {
	return state.commitWhenAborted !== 'yes'
}

export function rollbackRestoresOnAbort(): boolean {
	return state.phase !== 'rolledBack' || state.cleared === 0
}
