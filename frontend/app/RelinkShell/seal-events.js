// seal-events — shared desk events between NITE and BirthSetupGate:
// - SEAL_LOCAL_EVENT: open/run the local birth seal for the bound being
// - SEAL_ETHEREUM_EVENT: open the optional Ethereum anchor walkthrough
// - BIRTH_SEALED_EVENT: broadcast when either birth seal completes so NITE refreshes standing
export const SEAL_LOCAL_EVENT = 'neuma:seal-local';
export const SEAL_ETHEREUM_EVENT = 'neuma:seal-ethereum';
export const BIRTH_SEALED_EVENT = 'neuma:birth-sealed';
