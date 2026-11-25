export class FreelancerRentalSavedError extends Error {
  constructor(rentalId: string, cause: unknown) {
    super(
      `تم حفظ العقد (${rentalId}) لكن تعذر إكمال الربط: ${cause instanceof Error ? cause.message : String(cause)}. لا تعِد إنشاء العقد؛ راجع سجلات التأجير والحساب.`
    );
    this.name = 'FreelancerRentalSavedError';
  }
}
