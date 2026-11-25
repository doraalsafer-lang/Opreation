import type { LetterTemplate } from './letterTemplates';

type Translation = Pick<LetterTemplate, 'name' | 'title' | 'subject' | 'recipient' | 'recipientTitle' | 'contentHtml'>;

const B = (key: string) => `<strong>{{${key}}}</strong>`;
const driver = `${B('driver_name')}, a ${B('nationality')} national holding identity/residence number ${B('iqama_number')}`;
const vehicle = `${B('vehicle_model')}, plate number ${B('plate_number')}, chassis number ${B('chassis_number')}, serial number ${B('sequence_number')}`;
const company = `${B('company_name')}, commercial registration number ${B('cr_number')}`;

export const ENGLISH_LETTER_TEMPLATES: Record<string, Translation> = {
  'salary-certificate': {
    name: 'Salary and employment certificate', title: 'Salary and employment certificate', subject: 'Salary and employment certificate',
    recipient: 'To whom it may concern / banks and official institutions', recipientTitle: '',
    contentHtml: `<p>${company} certifies that ${driver} has been employed as ${B('job_title')} since ${B('join_date')} and remains employed as of the date of this certificate.</p>
<p>The fixed monthly salary is as follows:</p><ul><li>Basic salary: SAR ${B('basic_salary')}</li><li>Housing allowance: SAR ${B('housing_allowance')}</li><li>Transport allowance: SAR ${B('transport_allowance')}</li><li>Other allowances: SAR ${B('other_allowance')}</li><li>Total monthly salary: SAR ${B('total_salary')}</li></ul>
<p>This certificate is issued at the employee's request without financial or legal liability to third parties.</p>`,
  },
  'traffic-vehicle-authorization': {
    name: 'Vehicle driving authorization', title: 'Vehicle driving authorization', subject: 'Authorization to drive within and outside the Kingdom',
    recipient: 'General Directorate of Traffic / border authorities', recipientTitle: '',
    contentHtml: `<p>${company}, as the lawful owner or lessee of the vehicle, authorizes ${driver}, telephone ${B('driver_phone')}, to drive and use ${vehicle}.</p>
<p>This authorization covers driving within Saudi Arabia and abroad when required for company business, subject to applicable regulations and border requirements.</p>
<p>The authorized driver must carry a valid driving licence and the original authorization, comply with traffic regulations and assume legal responsibility for violations during its term. This authorization remains valid until revoked in writing.</p>`,
  },
  'traffic-possession-transfer': {
    name: 'Vehicle possession transfer and registration authorization', title: 'Vehicle possession transfer and registration authorization', subject: 'Notice of possession transfer and authorization to cancel or renew registration',
    recipient: 'General Directorate of Traffic', recipientTitle: '',
    contentHtml: `<p>${company} notifies you that possession of ${vehicle} has been transferred and operationally assigned to ${driver}.</p>
<p>The company authorizes the above person to approach the relevant authorities to cancel or renew the vehicle registration and complete related procedures. This authorization does not include selling, pledging or transferring ownership of the vehicle.</p><p>Please take the necessary action. The company is responsible for the accuracy of the information above.</p>`,
  },
  'traffic-surety': {
    name: 'Traffic incident appearance and financial guarantee', title: 'Appearance and financial guarantee', subject: 'Guarantee for a driver involved in a traffic incident',
    recipient: 'General Directorate of Traffic / competent authority', recipientTitle: '',
    contentHtml: `<p>${company}, as employer, provides a guarantee for ${driver}, assigned to drive ${vehicle}, in relation to the traffic incident: ${B('violation_details')}.</p>
<ol><li>The company guarantees the driver's attendance when required by the competent authority.</li><li>The company guarantees payment of applicable traffic fines arising from the incident.</li><li>The company reserves the right to recover amounts paid from the driver under applicable laws and agreements.</li></ol><p>This guarantee is issued at the request of the competent authority.</p>`,
  },
  'insurance-claim': {
    name: 'Traffic accident insurance claim', title: 'Traffic accident insurance claim', subject: 'Traffic accident claim – Najm report {{najm_report_number}}',
    recipient: 'Insurance company', recipientTitle: '',
    contentHtml: `<p>With reference to policy ${B('policy_number')} issued to ${company}, we submit a claim for the following accident:</p>
<ul><li>Najm report: ${B('najm_report_number')}</li><li>Accident date: ${B('accident_date')}</li><li>Vehicle: ${B('vehicle_model')}</li><li>Plate: ${B('plate_number')}</li><li>Chassis: ${B('chassis_number')}</li><li>Driver: ${B('driver_name')}, identity number ${B('iqama_number')}</li></ul>
<p>Please open a claim, inspect the vehicle and issue the approvals for repair or compensation under the policy. Supporting documents are attached.</p>`,
  },
  'insurance-fleet-endorsement': {
    name: 'Add or remove a vehicle from fleet insurance', title: 'Fleet insurance endorsement request', subject: 'Request to add or remove a vehicle from the fleet policy',
    recipient: 'Insurance company', recipientTitle: '',
    contentHtml: `<p>With reference to fleet policy ${B('policy_number')} issued to ${company}, please add or remove the following vehicle effective ${B('issue_date_gregorian')}:</p>
<ul><li>Vehicle: ${B('vehicle_model')}</li><li>Plate: ${B('plate_number')}</li><li>Chassis: ${B('chassis_number')}</li><li>Serial number: ${B('sequence_number')}</li></ul>
<p>Please issue the endorsement, advise us of any additional or refundable premium and provide an updated schedule of insured vehicles.</p>`,
  },
  'financial-advance': {
    name: 'Financial advance and custody acknowledgment', title: 'Financial advance and custody acknowledgment', subject: 'Acknowledgment of an advance or operational cash custody',
    recipient: 'Human Resources and Finance Department', recipientTitle: '',
    contentHtml: `<p>I, ${driver}, telephone ${B('driver_phone')}, acknowledge that I received SAR ${B('advance_amount')} from ${company} as an advance or operational cash custody, repayable to the company.</p>
<ol><li>I irrevocably consent to monthly salary deductions of SAR ${B('installment_amount')} until repayment, in accordance with Saudi labour law.</li><li>I will repay the outstanding balance upon termination of employment, and the company may deduct it from my final entitlements.</li><li>I will use the funds only for their intended operational purpose and provide supporting documents upon request.</li><li>I accept applicable civil and criminal responsibility for default or misuse, including the company's right to pursue legal claims and associated costs.</li></ol>
<p>Signed on ${B('issue_date_gregorian')}, corresponding to ${B('issue_date_hijri')}.</p>`,
  },
  'vehicle-custody': {
    name: 'Operational vehicle handover', title: 'Operational vehicle handover', subject: 'Vehicle handover and undertaking to safeguard it',
    recipient: 'Fleet and Operations Department', recipientTitle: '',
    contentHtml: `<p>On ${B('issue_date_gregorian')}, ${company} handed over ${vehicle} to ${driver} for operational delivery work. The recipient inspected and accepted its condition.</p>
<p><strong>Handover odometer:</strong> ${B('odometer_reading')} km.</p><p><strong>Inspection:</strong> body, tyres and spare, lights, brakes, fluids, air conditioning, documents, fire extinguisher and warning triangle were checked and observations recorded in the attached form.</p>
<ol><li>Use the vehicle only for operations and do not lend or hand it to others.</li><li>Follow the maintenance schedule and report faults or accidents immediately.</li><li>Safeguard the fuel card and use it only for this vehicle; accept responsibility for loss or misuse.</li><li>Accept responsibility for traffic violations during custody, which the company may deduct from entitlements.</li><li>Return the vehicle upon request or termination in the condition received, except for normal wear.</li></ol>`,
  },
  'platform-authorization': {
    name: 'Delivery platform driver authorization', title: 'Delivery driver authorization', subject: 'Authorization for {{platform_name}}',
    recipient: '{{platform_name}} management', recipientTitle: '',
    contentHtml: `<p>${company}, an approved operating partner of ${B('platform_name')}, authorizes ${driver}, telephone ${B('driver_phone')}, to work as a delivery driver under the company's fleet code.</p>
<p>The company confirms the driver is its employee and accepts responsibility for compliance with platform, quality and safety policies and the validity of driver and vehicle documents. It will cooperate in resolving operational issues.</p><p>This letter is issued at the driver's request for account activation and remains valid until further notice.</p>`,
  },
  'disciplinary-warning': {
    name: 'Administrative warning', title: 'Administrative warning', subject: 'Administrative warning concerning an operational violation',
    recipient: '{{driver_name}}', recipientTitle: '',
    contentHtml: `<p>To ${driver}, employed as ${B('job_title')}:</p><p>Operations management has observed reduced delivery performance, account suspension on ${B('platform_name')} and/or a violation of fleet instructions. Details: ${B('violation_details')}.</p>
<p>Under company work rules and Saudi labour law, this is an <strong>administrative warning</strong> requiring immediate corrective action and compliance with company instructions and performance standards.</p>
<p>Repeated violations may lead to further lawful disciplinary action, including salary deduction or termination where permitted. You may object in writing within the applicable period.</p>`,
  },
  'end-of-service-clearance': {
    name: 'Final employment clearance', title: 'Final employment clearance', subject: 'Final clearance and settlement',
    recipient: 'To whom it may concern', recipientTitle: '',
    contentHtml: `<p>${company} certifies that ${driver}, formerly employed as ${B('job_title')}, has ended employment and completed final clearance after:</p>
<ol><li>Returning vehicle ${B('plate_number')} and its accessories for inspection.</li><li>Settling all financial entitlements, advances, custody and deductions.</li><li>Cancelling the fuel card.</li><li>Handing over the ${B('platform_name')} account and removing its fleet association.</li></ol>
<p>Both parties are fully released from claims arising from the previous employment relationship. This letter is issued at the employee's request.</p>`,
  },
};

export function getLetterTemplateForLanguage(template: LetterTemplate, language: 'ar' | 'en'): LetterTemplate {
  return language === 'en' ? { ...template, ...ENGLISH_LETTER_TEMPLATES[template.id] } : template;
}
