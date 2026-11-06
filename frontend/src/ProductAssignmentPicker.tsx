export type AssignableProduct = { id: string; name: string }

export function ProductAssignmentPicker({
  products,
  value,
  onChange,
  emptyText,
}: {
  products: AssignableProduct[]
  value: string[]
  onChange: (productIds: string[]) => void
  emptyText: string
}) {
  if (!products.length) return <p className="form-hint">{emptyText}</p>
  return (
    <div className="event-product-options" role="group" aria-label="Products assigned to this unit">
      {products.map((product) => (
        <label key={product.id}>
          <input
            type="checkbox"
            checked={value.includes(product.id)}
            onChange={(event) => onChange(event.target.checked
              ? [...value, product.id]
              : value.filter((id) => id !== product.id))}
          />
          <span>{product.name}</span>
        </label>
      ))}
    </div>
  )
}
