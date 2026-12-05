/**
 * Source of the prelude that every compiled program gets.
 *
 * It is parsed separately and prepended as AST statements by the CLI
 * pipeline, so spans in the user's source are never shifted.
 */
export const PRELUDE_SOURCE = `
enum Option<T> { Some(T), None }
enum Result<T, E> { Ok(T), Err(E) }
`;
