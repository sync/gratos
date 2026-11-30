import type { ID } from "gratos";

/** @gqlType */
class User {
  /** @gqlField */
  approve_post = requireAuthed(({ id }: { id: ID }) => {
    Post.approve(id);
    return true;
  });
}
