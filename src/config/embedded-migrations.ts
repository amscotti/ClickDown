import m001 from '../../migrations/001_create_users.sql' with { type: 'text' };
import m002 from '../../migrations/002_create_teams.sql' with { type: 'text' };
import m003 from '../../migrations/003_create_team_members.sql' with { type: 'text' };
import m004 from '../../migrations/004_create_boards.sql' with { type: 'text' };
import m005 from '../../migrations/005_create_columns.sql' with { type: 'text' };
import m006 from '../../migrations/006_create_tasks.sql' with { type: 'text' };
import m007 from '../../migrations/007_create_sessions.sql' with { type: 'text' };
import m008 from '../../migrations/008_create_indexes.sql' with { type: 'text' };
import m009 from '../../migrations/009_create_task_checklist.sql' with { type: 'text' };
import m010 from '../../migrations/010_add_task_archived.sql' with { type: 'text' };
import m011 from '../../migrations/011_create_task_activity.sql' with { type: 'text' };
import m012 from '../../migrations/012_add_tasks_column_archived_index.sql' with { type: 'text' };
import m013 from '../../migrations/013_add_position_and_count_indexes.sql' with { type: 'text' };
import m014 from '../../migrations/014_add_team_invite_token.sql' with { type: 'text' };
import m015 from '../../migrations/015_invite_token_unique.sql' with { type: 'text' };
import m016 from '../../migrations/016_task_comments_labels_attachments.sql' with { type: 'text' };
import m017 from '../../migrations/017_data_integrity.sql' with { type: 'text' };
import m018 from '../../migrations/018_api_tokens.sql' with { type: 'text' };
import m019 from '../../migrations/019_oauth.sql' with { type: 'text' };
import m020 from '../../migrations/020_create_task_links.sql' with { type: 'text' };

export const EMBEDDED_MIGRATIONS: ReadonlyArray<{ name: string; sql: string }> = [
  { name: '001_create_users.sql', sql: m001 },
  { name: '002_create_teams.sql', sql: m002 },
  { name: '003_create_team_members.sql', sql: m003 },
  { name: '004_create_boards.sql', sql: m004 },
  { name: '005_create_columns.sql', sql: m005 },
  { name: '006_create_tasks.sql', sql: m006 },
  { name: '007_create_sessions.sql', sql: m007 },
  { name: '008_create_indexes.sql', sql: m008 },
  { name: '009_create_task_checklist.sql', sql: m009 },
  { name: '010_add_task_archived.sql', sql: m010 },
  { name: '011_create_task_activity.sql', sql: m011 },
  { name: '012_add_tasks_column_archived_index.sql', sql: m012 },
  { name: '013_add_position_and_count_indexes.sql', sql: m013 },
  { name: '014_add_team_invite_token.sql', sql: m014 },
  { name: '015_invite_token_unique.sql', sql: m015 },
  { name: '016_task_comments_labels_attachments.sql', sql: m016 },
  { name: '017_data_integrity.sql', sql: m017 },
  { name: '018_api_tokens.sql', sql: m018 },
  { name: '019_oauth.sql', sql: m019 },
  { name: '020_create_task_links.sql', sql: m020 },
];
