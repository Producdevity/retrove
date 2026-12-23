import { PersonProperty } from "./constants";

const BUILT_IN_LABEL = /^_\$!<(.+)>!\$_$/u;
/** Labels whose words are not the name in lowercase with spaces. */
const LABELS: Readonly<Record<string, string>> = {
  HomeFAX: "home fax",
  WorkFAX: "work fax",
  OtherFAX: "other fax",
  HomePage: "home page",
};
const PROPERTY_NAMES: ReadonlyMap<number, string> = new Map([
  [PersonProperty.FirstName.id, "First"],
  [PersonProperty.LastName.id, "Last"],
  [PersonProperty.MiddleName.id, "Middle"],
  [PersonProperty.Prefix.id, "Prefix"],
  [PersonProperty.Suffix.id, "Suffix"],
  [PersonProperty.Nickname.id, "Nickname"],
  [PersonProperty.FirstNamePhonetic.id, "Phonetic First Name"],
  [PersonProperty.LastNamePhonetic.id, "Phonetic Last Name"],
  [PersonProperty.MiddleNamePhonetic.id, "Phonetic Middle Name"],
  [PersonProperty.Organization.id, "Company"],
  [PersonProperty.JobTitle.id, "Job Title"],
  [PersonProperty.Department.id, "Department"],
  [PersonProperty.Email.id, "Email"],
  [PersonProperty.Birthday.id, "Birthday"],
  [PersonProperty.Note.id, "Notes"],
  [PersonProperty.CreationDate.id, "Creation Date"],
  [PersonProperty.ModificationDate.id, "Modification Date"],
  [PersonProperty.Address.id, "Address"],
  [PersonProperty.Date.id, "Date"],
  [PersonProperty.Kind.id, "Kind"],
  [PersonProperty.Phone.id, "Phone"],
  [PersonProperty.InstantMessage.id, "Instant Message"],
  [PersonProperty.SocialProfile.id, "Social Profile"],
  [PersonProperty.URL.id, "URL"],
  [PersonProperty.RelatedNames.id, "Related Name"],
]);

/** The words for a built-in label; any other label is already in the words of its author. */
export function localizedLabel(label: string): string {
  const name = BUILT_IN_LABEL.exec(label)?.[1];
  return name === undefined ? label : (LABELS[name] ?? name.toLowerCase());
}
export const localizedPropertyName = (property: number): string | undefined =>
  PROPERTY_NAMES.get(property);
