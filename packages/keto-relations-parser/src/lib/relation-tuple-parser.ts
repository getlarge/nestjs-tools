import { error, Result, value } from 'defekt';

import { RelationTupleSyntaxError } from './errors/relation-tuple-syntax.error';
import { UnknownError } from './errors/unknown.error';
import { type IRelationTuple, RelationTuple } from './relation-tuple';

type Namespace = string;
type TupleObject = string;
type Relation = string;
type SubjectId = string;
type SubjectNamespace = string;
type SubjectObject = string;
type SubjectRelation = string;

type RelationTupleString =
  | `${Namespace}:${TupleObject}`
  | `${Namespace}:${TupleObject}#${Relation}`
  | `${Namespace}:${TupleObject}#${Relation}@${SubjectId}`
  | `${Namespace}:${TupleObject}#${Relation}@${SubjectNamespace}:${SubjectObject}`
  | `${Namespace}:${TupleObject}#${Relation}@${SubjectNamespace}:${SubjectObject}#${SubjectRelation}`
  | `${Namespace}:${TupleObject}#${Relation}@(${SubjectId})`
  | `${Namespace}:${TupleObject}#${Relation}@(${SubjectNamespace}:${SubjectObject})`
  | `${Namespace}:${TupleObject}#${Relation}@(${SubjectNamespace}:${SubjectObject}#${SubjectRelation})`;

const RESERVED_CHARACTERS = new Set([':', '#', '@']);

/**
 * Delimiters expected between the segments, in order:
 * `namespace:object#relation@subjectIdOrNamespace:subjectObject#subjectRelation`
 */
const SEGMENT_DELIMITERS = [':', '#', '@', ':', '#'] as const;

/**
 * Splits a relation tuple into its segments in a single pass (linear time, no backtracking).
 * Every segment is required and non-empty, except the subject relation after the last `#`.
 * Reserved characters (`:`, `#`, `@`) are only accepted as the expected delimiters.
 *
 * @returns the segments, or the position and symbol of the first syntax error
 */
function splitRelationTuple(input: string): { segments: string[] } | { position: number; symbol?: string } {
  const segments: string[] = [];
  let start = 0;

  for (let index = 0; index <= input.length; index++) {
    const char = input[index];
    const isEnd = index === input.length;
    if (!isEnd && !RESERVED_CHARACTERS.has(char)) {
      continue;
    }

    const segment = input.slice(start, index);
    const isSubjectRelation = segments.length === SEGMENT_DELIMITERS.length;
    if (segment.length === 0 && !isSubjectRelation) {
      return { position: index, symbol: char };
    }
    segments.push(segment);

    if (isEnd) {
      break;
    }
    if (char !== SEGMENT_DELIMITERS[segments.length - 1]) {
      return { position: index, symbol: char };
    }
    start = index + 1;
  }

  return { segments };
}

/**
 * @description Parses the given string to a {@link RelationTuple} in a single linear pass
 * str syntax:
 * ```
 * <relation-tuple> ::= <object>'#'relation'@'<subject> | <object>'#'relation'@('<subject>')'
 * <object> ::= namespace':'object_id
 * <subject> ::= subject_id | <subject_set>
 * <subject_set> ::= <object>'#'relation
 * ```
 *
 * @example `object#relation@subject`
 * The characters `:@#()` are reserved for syntax use only (=> forbidden in values)
 *
 * @param str
 * @return The parsed {@link RelationTuple} or {@link RelationTupleSyntaxError} in case of an invalid string.
 */
export function parseRelationTuple(input: string): Result<RelationTuple, RelationTupleSyntaxError | UnknownError> {
  /**
   * parenthesis could be used to group a subject set but are not allowed in any segment
   * so we remove them here as they do not affect the parsing
   */
  const cleanInput = input.replace(/[()]/g, '');

  const split = splitRelationTuple(cleanInput);
  if ('position' in split) {
    return error(
      new RelationTupleSyntaxError({
        data: {
          errors: [
            {
              wholeInput: cleanInput,
              line: 1,
              charPositionInLine: split.position,
              ...(split.symbol && { offendingSymbol: split.symbol }),
            },
          ],
        },
      }),
    );
  }

  const match = split.segments;

  const [namespace, object, relation, idOrNamespace, subjectObject, subjectRelation] = Array.from(
    { length: SEGMENT_DELIMITERS.length + 1 },
    (_, index) => match[index]?.trim() ?? '',
  );

  try {
    const result = new RelationTuple(namespace, object, relation, '');

    if (subjectRelation) {
      result.subjectIdOrSet = {
        namespace: idOrNamespace,
        object: subjectObject,
        relation: subjectRelation,
      };
    } else if (subjectObject) {
      result.subjectIdOrSet = {
        namespace: idOrNamespace,
        object: subjectObject,
      };
    } else if (idOrNamespace) {
      result.subjectIdOrSet = idOrNamespace;
    }

    return value(result);
  } catch (e) {
    return error(new UnknownError({ data: e }));
  }
}

/**
 * @description Converts a {@link RelationTuple} to a string
 * @example
 * ```typescript
 * const relationTuple = new RelationTuple('namespace', 'object', 'relation', 'subjectId');
 * relationTuple.toString() // => 'namespace:object#relation@subjectId'
 * ```
 *
 * @param tuple
 * @returns
 */
export const relationTupleToString = (tuple: Partial<IRelationTuple>): RelationTupleString => {
  const base: `${string}:${string}#${string}` = `${tuple.namespace}:${tuple.object}#${tuple.relation}`;
  if (!tuple.subjectIdOrSet) {
    return base;
  }
  if (typeof tuple.subjectIdOrSet === 'string') {
    return `${base}@${tuple.subjectIdOrSet}`;
  }
  const { namespace, object, relation } = tuple.subjectIdOrSet;
  if (!relation) {
    return `${base}@${namespace}:${object}`;
  }
  return `${base}@${namespace}:${object}#${relation}`;
};
