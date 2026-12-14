// Browser recording (OctoMeet extension): start / parts / heartbeat / finish / abort. See api/lib/rec.js.
import { sb } from './lib/supa.js';
import { currentUser } from './lib/session.js';
import { stopOrchestratorJob } from './lib/orch.js';
import { recordingGate } from './lib/plan.js';
import { createRecHandler } from './lib/rec.js';

export default createRecHandler({ sb, currentUser, stopOrchestratorJob, recordingGate });
