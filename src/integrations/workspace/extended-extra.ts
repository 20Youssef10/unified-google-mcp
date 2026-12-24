import type { IntegrationModule } from '../types.js';
import { calendarTasksTools } from './extras/calendar-tasks.js';
import { chatPeopleTools } from './extras/chat-people.js';
import { formsKeepMeetTools } from './extras/forms-keep-meet.js';
import { scriptGroupsTools } from './extras/script-groups.js';

const CAL_EVENTS = 'https://www.googleapis.com/auth/calendar.events';
const TASKS_RW = 'https://www.googleapis.com/auth/tasks';
const CHAT_SPACES = 'https://www.googleapis.com/auth/chat.spaces';
const CONTACTS = 'https://www.googleapis.com/auth/contacts';
const KEEP_RW = 'https://www.googleapis.com/auth/keep';

/**
 * v0.4.0 Workspace expansion, part 2: composed from service-specific slices in
 * `./extras/` (Calendar/Tasks, Chat/People, Forms/Keep/Meet, Script/Groups).
 * Keeps the single `workspace:extras` module id and requiredScopes contract.
 */
export const workspaceExtrasModule: IntegrationModule = {
  id: 'workspace:extras',
  category: 'workspace',
  displayName: 'Workspace Extras (Calendar RSVP, Tasks, Chat, People, Forms, Keep, Meet, Script, Groups)',
  mode: 'hybrid',
  requiredScopes: [CAL_EVENTS, TASKS_RW, CHAT_SPACES, CONTACTS, KEEP_RW],
  tools: [
    ...calendarTasksTools,
    ...chatPeopleTools,
    ...formsKeepMeetTools,
    ...scriptGroupsTools,
  ],
};
