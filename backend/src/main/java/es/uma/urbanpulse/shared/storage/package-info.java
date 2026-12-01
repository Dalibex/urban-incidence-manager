/**
 * Storage of the evidence files outside the relational database (ADR-0027). The rest of the code
 * only knows {@link es.uma.urbanpulse.shared.storage.StorageService}; {@code STORAGE_PROVIDER}
 * chooses {@link es.uma.urbanpulse.shared.storage.LocalFsStorage}, the {@code evidence_data}
 * volume, or {@code CloudinaryStorage}. The keys are generated here, never taken from the client,
 * are the same in every provider and are not public URLs.
 *
 * <p>Decisions: ADR-0010, ADR-0027 ({@code docs/adr/}).
 */
package es.uma.urbanpulse.shared.storage;
