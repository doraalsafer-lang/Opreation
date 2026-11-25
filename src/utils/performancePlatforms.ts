import type {
  DriverPerformanceRecord, PerformanceContract, PerformanceDriver, PerformancePlatform,
} from '../types/driverPerformance';

export function driverPerformanceAssignment(
  driver: PerformanceDriver,
  platforms: PerformancePlatform[],
  contracts: PerformanceContract[],
): { platformId: string | null; contractId: string | null } {
  const assigned = driver.platformId;
  if (!assigned) return { platformId: null, contractId: null };
  const contract = contracts.find((item) => item.id === assigned);
  if (contract?.platformId && platforms.some((platform) => platform.id === contract.platformId)) {
    return { platformId: contract.platformId, contractId: contract.id };
  }
  if (platforms.some((platform) => platform.id === assigned)) {
    return { platformId: assigned, contractId: null };
  }
  return { platformId: null, contractId: null };
}

export function performancePlatformName(
  record: Pick<DriverPerformanceRecord, 'platformId' | 'platformName'>,
  platforms: PerformancePlatform[],
  unassigned: string,
): string {
  if (!record.platformId) return unassigned;
  return record.platformName || platforms.find((platform) => platform.id === record.platformId)?.name || record.platformId;
}

export function performanceContractName(
  record: Pick<DriverPerformanceRecord, 'contractId' | 'contractNumber'>,
  contracts: PerformanceContract[],
  unassigned: string,
): string {
  if (!record.contractId) return unassigned;
  return record.contractNumber || contracts.find((contract) => contract.id === record.contractId)?.contractNumber || record.contractId;
}
