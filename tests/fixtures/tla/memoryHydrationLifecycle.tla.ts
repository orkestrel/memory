// Traces: src/core/MemoryStore.ts:853-922

interface MemoryHydrationLifecycleState {
	pendingSnapshot: 'yes' | 'no'
	hydratePhase: 'idle' | 'running' | 'done'
	destroyed: 'no' | 'yes'
	aborted: 'no' | 'yes'
	destroyedFlag: 'no' | 'yes'
	abortedFlag: 'no' | 'yes'
	hydrateRuns: 0 | 1 | 2
	workAtDestroy: 'no' | 'yes'
	workAtAbort: 'no' | 'yes'
}

const state: MemoryHydrationLifecycleState = {
	pendingSnapshot: 'yes',
	hydratePhase: 'idle',
	destroyed: 'no',
	aborted: 'no',
	destroyedFlag: 'no',
	abortedFlag: 'no',
	hydrateRuns: 0,
	workAtDestroy: 'no',
	workAtAbort: 'no',
}

export function startHydrate(): void {
	if (state.hydratePhase !== 'idle' || state.pendingSnapshot !== 'yes') return
	state.hydratePhase = 'running'
	state.hydrateRuns = state.hydrateRuns === 0 ? 1 : 2
}

export function destroyDuringHydrate(): void {
	if (state.hydratePhase !== 'running' || state.destroyed === 'yes') return
	state.destroyed = 'yes'
	state.destroyedFlag = 'yes'
}

export function abortDuringHydrate(): void {
	if (state.hydratePhase !== 'running' || state.aborted === 'yes') return
	state.aborted = 'yes'
	state.abortedFlag = 'yes'
}

export function finishHydrate(): void {
	if (state.hydratePhase !== 'running') return
	state.hydratePhase = 'done'
	state.pendingSnapshot = 'no'
}

export function runWork(): void {
	if (state.hydratePhase !== 'done') return
	if (state.destroyed === 'yes') return
	if (state.aborted === 'yes') return
	state.workAtDestroy = state.destroyedFlag
	state.workAtAbort = state.abortedFlag
}

export function secondInvoke(): void {
	if (state.hydratePhase !== 'done' || state.pendingSnapshot !== 'yes') return
	state.hydrateRuns = state.hydrateRuns === 0 ? 1 : 2
}

export function noWorkAfterDestroyDuringHydrate(): boolean {
	return state.workAtDestroy !== 'yes'
}

export function noWorkAfterAbortDuringHydrate(): boolean {
	return state.workAtAbort !== 'yes'
}

export function hydrateAtMostOnce(): boolean {
	return state.hydrateRuns <= 1
}
