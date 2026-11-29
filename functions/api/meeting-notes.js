import { meetingAPI } from '../../lib/meeting-api.js';

export const onRequest = ({ request, env }) => meetingAPI(request, env);
