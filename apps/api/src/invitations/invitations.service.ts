import { Inject, Injectable } from '@nestjs/common';
import type { MembershipRole } from '@firmmanger/shared';
import type { Pool, QueryResultRow } from 'pg';
import type { ActorContext } from '../auth/actor.js';
import { withActor } from '../common/with-actor.js';
import { PG_POOL } from '../database/pg-pool.provider.js';
import type {
  CreatedInvitation,
  InvitationDetails,
  InvitationSummary,
} from './invitations.types.js';

interface CreatedInvitationRow extends QueryResultRow {
  invitation_id: string;
  token: string;
}

interface InvitationSummaryRow extends QueryResultRow {
  id: string;
  email: string;
  role: MembershipRole;
  expires_at: string;
  created_at: string;
}

interface InvitationDetailsRow extends QueryResultRow {
  firm_name: string;
  organization_name: string;
  role: MembershipRole;
  email_masked: string;
  expires_at: string;
}

interface AcceptedInvitationRow extends QueryResultRow {
  organization_id: string;
}

@Injectable()
export class InvitationsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async create(
    actor: ActorContext,
    organizationId: string,
    email: string,
    role: MembershipRole,
  ): Promise<CreatedInvitation> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<CreatedInvitationRow>(
        `select invitation_id, token
         from public.create_invitation($1, $2, $3)`,
        [organizationId, email, role],
      ),
    );
    const row = result.rows[0];

    if (!row) {
      throw new Error('invitation creation returned no row');
    }

    return { invitationId: row.invitation_id, token: row.token };
  }

  async listPending(actor: ActorContext, organizationId: string): Promise<InvitationSummary[]> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<InvitationSummaryRow>(
        `select
           id,
           email,
           role,
           expires_at::text as expires_at,
           created_at::text as created_at
         from public.invitations
         where organization_id = $1
           and accepted_at is null
           and revoked_at is null
         order by created_at desc`,
        [organizationId],
      ),
    );

    return result.rows.map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    }));
  }

  async get(actor: ActorContext, token: string): Promise<InvitationDetails> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<InvitationDetailsRow>(
        `select
           firm_name,
           organization_name,
           role,
           email_masked,
           expires_at::text as expires_at
         from public.get_invitation($1)`,
        [token],
      ),
    );
    const row = result.rows[0];

    if (!row) {
      throw new Error('invitation lookup returned no row');
    }

    return {
      firmName: row.firm_name,
      organizationName: row.organization_name,
      role: row.role,
      emailMasked: row.email_masked,
      expiresAt: row.expires_at,
    };
  }

  async accept(actor: ActorContext, token: string): Promise<string> {
    const result = await withActor(this.pool, actor, (client) =>
      client.query<AcceptedInvitationRow>(
        `select public.accept_invitation($1) as organization_id`,
        [token],
      ),
    );
    const row = result.rows[0];

    if (!row) {
      throw new Error('invitation acceptance returned no organization');
    }

    return row.organization_id;
  }

  async revoke(actor: ActorContext, invitationId: string): Promise<void> {
    await withActor(this.pool, actor, (client) =>
      client.query(`select public.revoke_invitation($1)`, [invitationId]),
    );
  }
}
