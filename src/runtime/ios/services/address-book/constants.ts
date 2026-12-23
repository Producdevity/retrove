export const ERROR_DOMAIN = "ABAddressBookErrorDomain";
/** ABAddressBook error codes. */
export const AddressBookError = { NotPermittedByStore: 0, NotPermittedByUser: 1 } as const;
/** ABAuthorizationStatus. */
export const AuthorizationStatus = {
  NotDetermined: 0,
  Restricted: 1,
  Denied: 2,
  Authorized: 3,
} as const;
/** kABMultiValueMask: set on the property type of a multi-value property. */
export const MULTI_VALUE_MASK = 0x100;
/** ABPropertyType of a single value. */
export const PropertyType = {
  Invalid: 0,
  String: 1,
  Integer: 2,
  Real: 3,
  DateTime: 4,
  Dictionary: 5,
} as const;
export const MultiPropertyType = {
  String: MULTI_VALUE_MASK | PropertyType.String,
  Integer: MULTI_VALUE_MASK | PropertyType.Integer,
  Real: MULTI_VALUE_MASK | PropertyType.Real,
  DateTime: MULTI_VALUE_MASK | PropertyType.DateTime,
  Dictionary: MULTI_VALUE_MASK | PropertyType.Dictionary,
} as const;
/** The ABPropertyID of each person property and the type of its value, as iOS 7 defines them. */
export const PersonProperty = {
  FirstName: { id: 0, type: PropertyType.String },
  LastName: { id: 1, type: PropertyType.String },
  Phone: { id: 3, type: MultiPropertyType.String },
  Email: { id: 4, type: MultiPropertyType.String },
  Address: { id: 5, type: MultiPropertyType.Dictionary },
  MiddleName: { id: 6, type: PropertyType.String },
  FirstNamePhonetic: { id: 7, type: PropertyType.String },
  MiddleNamePhonetic: { id: 8, type: PropertyType.String },
  LastNamePhonetic: { id: 9, type: PropertyType.String },
  Organization: { id: 10, type: PropertyType.String },
  Department: { id: 11, type: PropertyType.String },
  Date: { id: 12, type: MultiPropertyType.DateTime },
  InstantMessage: { id: 13, type: MultiPropertyType.Dictionary },
  Note: { id: 14, type: PropertyType.String },
  Kind: { id: 15, type: PropertyType.Integer },
  Birthday: { id: 17, type: PropertyType.DateTime },
  JobTitle: { id: 18, type: PropertyType.String },
  Nickname: { id: 19, type: PropertyType.String },
  Prefix: { id: 20, type: PropertyType.String },
  Suffix: { id: 21, type: PropertyType.String },
  URL: { id: 22, type: MultiPropertyType.String },
  RelatedNames: { id: 23, type: MultiPropertyType.String },
  CreationDate: { id: 26, type: PropertyType.DateTime },
  ModificationDate: { id: 27, type: PropertyType.DateTime },
  SocialProfile: { id: 46, type: MultiPropertyType.Dictionary },
} as const;
export const PERSON_PROPERTY_TYPES: ReadonlyMap<number, number> = new Map(
  Object.values(PersonProperty).map(({ id, type }) => [id, type]),
);
/** The name of a group, the one property groups have. */
export const GROUP_NAME = 3;
export const GROUP_PROPERTY_TYPES: ReadonlyMap<number, number> = new Map([
  [GROUP_NAME, PropertyType.String],
]);
/** Properties of sources; there is no source to have them. */
const SourceProperty = { Name: 2, Type: 3 } as const;
/** ABRecordType. */
export const RecordType = { Person: 0, Group: 1 } as const;
/** kABPersonKindOrganization. */
export const KIND_ORGANIZATION = 1;
/** ABPropertyID data symbols. */
export const AddressBookProperties: Readonly<Record<string, number>> = {
  ...Object.fromEntries(
    Object.entries(PersonProperty).map(([name, { id }]) => [`_kABPerson${name}Property`, id]),
  ),
  _kABGroupNameProperty: GROUP_NAME,
  _kABSourceNameProperty: SourceProperty.Name,
  _kABSourceTypeProperty: SourceProperty.Type,
};
/** CFNumber constants for the kind of a person. */
export const PersonKinds: Readonly<Record<string, number>> = {
  _kABPersonKindPerson: 0,
  _kABPersonKindOrganization: KIND_ORGANIZATION,
};
export const AddressKey = {
  Street: "Street",
  City: "City",
  State: "State",
  ZIP: "ZIP",
  Country: "Country",
  CountryCode: "CountryCode",
} as const;
/** The label for something every language has its own word for. */
export const builtInLabel = (name: string): string => `_$!<${name}>!$_`;
const RELATIONS =
  "Assistant Brother Child Father Friend Manager Mother Parent Partner Sister Spouse".split(" ");
const MESSAGE_SERVICES = "AIM Facebook GaduGadu GoogleTalk ICQ Jabber MSN QQ Skype Yahoo".split(
  " ",
);
const SOCIAL_SERVICES = "Facebook Flickr GameCenter LinkedIn Myspace SinaWeibo Twitter".split(" ");
/** CFString constants: generic and phone labels, address and instant message keys. */
export const AddressBookSymbols: Readonly<Record<string, string>> = {
  _ABAddressBookErrorDomain: ERROR_DOMAIN,
  _kABHomeLabel: "_$!<Home>!$_",
  _kABWorkLabel: "_$!<Work>!$_",
  _kABOtherLabel: "_$!<Other>!$_",
  _kABPersonHomePageLabel: "_$!<HomePage>!$_",
  _kABPersonPhoneMobileLabel: "_$!<Mobile>!$_",
  _kABPersonPhoneIPhoneLabel: "iPhone",
  _kABPersonPhoneMainLabel: "_$!<Main>!$_",
  _kABPersonPhoneHomeFAXLabel: "_$!<HomeFAX>!$_",
  _kABPersonPhoneWorkFAXLabel: "_$!<WorkFAX>!$_",
  _kABPersonPhonePagerLabel: "_$!<Pager>!$_",
  _kABPersonPhoneOtherFAXLabel: builtInLabel("OtherFAX"),
  _kABPersonAnniversaryLabel: builtInLabel("Anniversary"),
  ...Object.fromEntries(RELATIONS.map((name) => [`_kABPerson${name}Label`, builtInLabel(name)])),
  ...Object.fromEntries(
    Object.values(AddressKey).map((name) => [`_kABPersonAddress${name}Key`, name]),
  ),
  ...Object.fromEntries(
    MESSAGE_SERVICES.map((name) => [`_kABPersonInstantMessageService${name}`, name]),
  ),
  ...Object.fromEntries(
    SOCIAL_SERVICES.map((name) => [`_kABPersonSocialProfileService${name}`, name.toLowerCase()]),
  ),
  _kABPersonSocialProfileURLKey: "url",
  _kABPersonSocialProfileServiceKey: "service",
  _kABPersonSocialProfileUsernameKey: "username",
  _kABPersonSocialProfileUserIdentifierKey: "identifier",
  _kABPersonInstantMessageServiceKey: "service",
  _kABPersonInstantMessageUsernameKey: "username",
};
