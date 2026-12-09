import type { RelationSchema } from '@orkestrel/relation'
import type { MEMORY_TABLES } from './schemas.js'
import { belongsTo, hasThrough } from '@orkestrel/relation'

/** Defines the declarative `@orkestrel/relation` links over {@link MEMORY_TABLES}. */
export const MEMORY_RELATIONS: RelationSchema<typeof MEMORY_TABLES> = Object.freeze({
	artifacts: Object.freeze({
		parent: Object.freeze(belongsTo('parent', 'artifacts')),
	}),
	claims: Object.freeze({
		sources: Object.freeze(hasThrough('supports', 'claim', 'episode', 'episodes')),
	}),
	edges: Object.freeze({
		sources: Object.freeze(hasThrough('grounds', 'edge', 'episode', 'episodes')),
	}),
})
