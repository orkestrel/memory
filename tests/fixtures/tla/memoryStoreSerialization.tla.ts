// Traces: src/core/MemoryStore.ts:687-714
// Traces: src/core/MemoryStore.ts:1026-1064
// Traces: src/core/MemoryStore.ts:1133-1146

interface MemoryStoreSerializationState {
	op1: 'idle' | 'active' | 'flushing' | 'done'
	op2: 'idle' | 'waiting' | 'active' | 'done'
	close: 'idle' | 'waiting' | 'active' | 'done'
	tail: 'free' | 'op1' | 'op2' | 'close'
	active: 0 | 1 | 2
	destroyed: 'no' | 'yes'
	destroyedFlag: 'no' | 'yes'
	event2AtDestroy: 'no' | 'yes'
	op1DoneFlag: 'no' | 'yes'
	closeBeforeOpDone: 'no' | 'yes'
}

const state: MemoryStoreSerializationState = {
	op1: 'idle',
	op2: 'idle',
	close: 'idle',
	tail: 'free',
	active: 0,
	destroyed: 'no',
	destroyedFlag: 'no',
	event2AtDestroy: 'no',
	op1DoneFlag: 'no',
	closeBeforeOpDone: 'no',
}

export function startOp1(): void {
	if (state.op1 !== 'idle' || state.tail !== 'free') return
	state.op1 = 'active'
	state.tail = 'op1'
	state.active = state.active === 0 ? 1 : 2
}

export function queueOp2(): void {
	if (state.op2 !== 'idle' || state.op1 === 'idle') return
	if (state.tail !== 'free') {
		state.op2 = 'waiting'
		return
	}
	state.op2 = 'active'
	state.tail = 'op2'
	state.active = state.active === 0 ? 1 : 2
}

export function startWaitingOp2(): void {
	if (state.op2 !== 'waiting') return
	if (state.tail !== 'free') return
	state.op2 = 'active'
	state.tail = 'op2'
	state.active = state.active === 0 ? 1 : 2
}

export function finishOp1(): void {
	if (state.op1 !== 'active') return
	state.op1 = 'flushing'
	state.active = state.active === 2 ? 1 : 0
	state.tail = 'free'
	state.op1DoneFlag = 'yes'
}

export function fireEvent1Destroy(): void {
	if (state.op1 !== 'flushing') return
	state.destroyed = 'yes'
	state.destroyedFlag = 'yes'
}

export function fireEvent2(): void {
	if (state.op1 !== 'flushing') return
	if (state.destroyed === 'yes') return
	state.event2AtDestroy = state.destroyedFlag
	state.op1 = 'done'
}

export function stopFlushOnDestroy(): void {
	if (state.op1 !== 'flushing' || state.destroyed !== 'yes') return
	state.op1 = 'done'
}

export function finishOp2(): void {
	if (state.op2 !== 'active') return
	state.op2 = 'done'
	state.active = state.active === 2 ? 1 : 0
	state.tail = 'free'
}

export function requestClose(): void {
	if (state.close !== 'idle' || state.op1 === 'idle') return
	state.destroyed = 'yes'
	state.destroyedFlag = 'yes'
	if (state.tail !== 'free') {
		state.close = 'waiting'
		return
	}
	state.close = 'active'
	state.tail = 'close'
	state.closeBeforeOpDone = state.op1DoneFlag === 'no' ? 'yes' : 'no'
}

export function startWaitingClose(): void {
	if (state.close !== 'waiting') return
	if (state.tail !== 'free') return
	state.close = 'active'
	state.tail = 'close'
	state.closeBeforeOpDone = state.op1DoneFlag === 'no' ? 'yes' : 'no'
}

export function finishClose(): void {
	if (state.close !== 'active') return
	state.close = 'done'
	state.tail = 'free'
}

export function singleActiveOperation(): boolean {
	return state.active <= 1
}

export function noEventAfterDestroy(): boolean {
	return state.event2AtDestroy !== 'yes'
}

export function closeAfterPriorOperations(): boolean {
	return state.closeBeforeOpDone !== 'yes'
}
