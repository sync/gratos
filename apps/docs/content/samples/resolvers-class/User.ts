/** @gqlType */
class User {
  _bestFriendID: number;

  constructor(_bestFriendID: number) {
    this._bestFriendID = _bestFriendID;
  }
  /** @gqlField */
  bestFriend(order: string, context: GqlContext): User {
    return context.db.getSortedFriends(this._bestFriendID, order);
  }
}

/** @gqlContext */
type GqlContext = {
  db: { getSortedFriends(id: number, order: string): User };
};
