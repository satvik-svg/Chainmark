const fields = [
  ["description", "Company description", "What services do you provide?", "Describe your services and who uses them"],
  ["category", "Service category", "What is your main service?", "e.g. Cloud hosting"],
  ["country", "Headquarters", "Where are you based?", "City or country"],
  ["size_band", "Company size", "How many people work here?", "e.g. 51–200"],
  ["regions", "Hosting regions", "Where do you host data?", "e.g. EU, UK or not applicable"],
] as const;

type Profile = Partial<Record<typeof fields[number][0], string>>;

export function VendorFields({ listing, setup = false }: { listing?: Profile; setup?: boolean }) {
  return (
    <div className="vendor-fields">
      {fields.map(([name, title, question, placeholder]) => (
        <label key={name}>
          {setup ? question : title}
          {name === "description" ? (
            <textarea name={name} required={setup} rows={3} placeholder={placeholder}
              maxLength={2000} defaultValue={listing?.description} />
          ) : (
            <input name={name} required={setup} placeholder={placeholder} maxLength={100}
              defaultValue={listing?.[name]} />
          )}
        </label>
      ))}
    </div>
  );
}
