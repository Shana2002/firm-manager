export interface ActorContext {
  userId: string;
  email: string;
  /** Set only for /api/v1 requests authenticated with an API key. */
  apiOrganizationId?: string;
}
