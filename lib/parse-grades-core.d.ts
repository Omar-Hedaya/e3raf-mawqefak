export interface ExistingAssessment {
  id: string;
  name: string;
  max?: number;
}

export interface SmartImportFileData {
  mimeType?: string;
  base64?: string;
}

export interface ParseGradesRequestBody {
  mode?: string;
  activeSubjects?: string[];
  studentIdentifier?: string;
  text?: string;
  fileData?: SmartImportFileData | null;
  existingAssessments?: ExistingAssessment[];
}

export interface ParseGradesResult {
  status: number;
  payload: Record<string, unknown>;
}

export function parseGradesRequest(
  body?: ParseGradesRequestBody,
  apiKey?: string
): Promise<ParseGradesResult>;
