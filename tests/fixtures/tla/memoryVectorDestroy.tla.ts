// Traces: src/core/Memory.ts:1066-1140
// Traces: src/core/Memory.ts:1181-1238
// Traces: src/core/Memory.ts:1317-1370
// Traces: src/core/Memory.ts:1610-1625
// Traces: src/core/Memory.ts:1745-1755

interface MemoryVectorDestroyState {
	epoch: 0 | 1
	searchEpoch: 0 | 1
	resetActive: 'no' | 'yes'
	searchPhase: 'idle' | 'indexing' | 'syncing' | 'returned'
	indexDirty: 'yes' | 'no'
	neuralDirty: 'yes' | 'no'
	syncBatch: 0 | 1 | 2
	aborted: 'no' | 'yes'
	vectorDestroyed: 'no' | 'yes'
	storeDestroyed: 'no' | 'yes'
	resultAfterDestroy: 'no' | 'yes'
	writeAfterDestroy: 'no' | 'yes'
	staleCleanMark: 'no' | 'yes'
	lostDiffOnAbort: 'no' | 'yes'
}

const state: MemoryVectorDestroyState = {
	epoch: 0,
	searchEpoch: 0,
	resetActive: 'no',
	searchPhase: 'idle',
	indexDirty: 'yes',
	neuralDirty: 'yes',
	syncBatch: 0,
	aborted: 'no',
	vectorDestroyed: 'no',
	storeDestroyed: 'no',
	resultAfterDestroy: 'no',
	writeAfterDestroy: 'no',
	staleCleanMark: 'no',
	lostDiffOnAbort: 'no',
}

export function startSearch(): void {
	if (state.searchPhase !== 'idle' || state.storeDestroyed === 'yes') return
	state.searchEpoch = state.epoch
	state.searchPhase = 'indexing'
	state.aborted = 'no'
}

export function beginReset(): void {
	if (state.resetActive !== 'no' || state.epoch !== 0 || state.storeDestroyed === 'yes') return
	state.resetActive = 'yes'
	state.epoch = 1
	state.indexDirty = 'yes'
	state.neuralDirty = 'yes'
}

export function finishIndexBuild(): void {
	if (state.searchPhase !== 'indexing') return
	state.searchPhase = 'syncing'
	const wasResetting = state.resetActive === 'yes' || state.searchEpoch !== state.epoch
	if (state.resetActive === 'yes' || state.searchEpoch !== state.epoch) return
	state.indexDirty = 'no'
	if (wasResetting) state.staleCleanMark = 'yes'
}

export function writeVectorBatch(): void {
	if (state.searchPhase !== 'syncing' || state.aborted === 'yes' || state.syncBatch === 2) return
	if (state.vectorDestroyed === 'yes') return
	state.writeAfterDestroy = state.vectorDestroyed
	state.syncBatch = state.syncBatch === 0 ? 1 : 2
}

export function abortSync(): void {
	if (state.searchPhase !== 'syncing' || state.aborted === 'yes') return
	state.aborted = 'yes'
}

export function completeSync(): void {
	if (state.searchPhase !== 'syncing') return
	const wasAborted = state.aborted === 'yes'
	if (state.aborted === 'yes') return
	if (state.storeDestroyed === 'yes') return
	state.resultAfterDestroy = state.storeDestroyed
	const wasResetting = state.resetActive === 'yes' || state.searchEpoch !== state.epoch
	if (state.resetActive === 'yes' || state.searchEpoch !== state.epoch) {
		state.searchPhase = 'returned'
		return
	}
	state.neuralDirty = 'no'
	if (wasAborted) state.lostDiffOnAbort = 'yes'
	if (wasResetting) state.staleCleanMark = 'yes'
	state.searchPhase = 'returned'
}

export function finishReset(): void {
	if (state.resetActive !== 'yes') return
	state.resetActive = 'no'
	state.indexDirty = 'yes'
	state.neuralDirty = 'yes'
}

export function destroyVector(): void {
	if (state.vectorDestroyed === 'yes') return
	state.vectorDestroyed = 'yes'
}

export function destroyStore(): void {
	if (state.storeDestroyed === 'yes') return
	state.storeDestroyed = 'yes'
	state.resetActive = 'no'
	state.indexDirty = 'yes'
	state.neuralDirty = 'yes'
}

export function noResultAfterDestroy(): boolean {
	return state.resultAfterDestroy !== 'yes'
}

export function noWriteAfterDestroy(): boolean {
	return state.writeAfterDestroy !== 'yes'
}

export function noStaleCleanMarkDuringReset(): boolean {
	return (
		state.staleCleanMark !== 'yes' &&
		(state.resetActive !== 'yes' || (state.indexDirty === 'yes' && state.neuralDirty === 'yes'))
	)
}

export function diffSurvivesAbortedSync(): boolean {
	return state.lostDiffOnAbort !== 'yes' && (state.aborted !== 'yes' || state.neuralDirty === 'yes')
}
