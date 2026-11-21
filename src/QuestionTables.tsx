// Small tables inside a question (for example a data table from a Word document).
// Students see them as plain tables; the creator can correct the words in each cell.

export type QuestionTable = string[][]

const cellStyle = { border: '1px solid rgba(128,128,128,0.55)', padding: '4px 8px', textAlign: 'left' as const, verticalAlign: 'top' as const, overflowWrap: 'anywhere' as const }

// Read-only: shows a question's tables (students, review screens, creator list).
export function QuestionTables({ tables }: { tables?: QuestionTable[] }) {
  if (!tables || tables.length === 0) return null
  return (
    <div style={{ display: 'grid', gap: 12, margin: '10px 0' }}>
      {tables.map((table, tableIndex) => (
        <div key={tableIndex} style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', minWidth: '50%', background: 'transparent' }}>
            <tbody>
              {table.map((row, rowIndex) => (
                <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex} style={cellStyle}>{cell}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}

// For the creator: change the words in the cells, delete a row, or remove a whole table.
export function TableEditor({ tables, onChange }: { tables: QuestionTable[]; onChange: (tables: QuestionTable[]) => void }) {
  if (tables.length === 0) return null
  const setCell = (tableIndex: number, rowIndex: number, cellIndex: number, value: string) =>
    onChange(tables.map((table, t) => (t !== tableIndex ? table : table.map((row, r) => (r !== rowIndex ? row : row.map((cell, c) => (c === cellIndex ? value : cell)))))))
  const removeRow = (tableIndex: number, rowIndex: number) =>
    onChange(tables.map((table, t) => (t !== tableIndex ? table : table.filter((_row, r) => r !== rowIndex))).filter((table) => table.length > 0))
  return (
    <div style={{ display: 'grid', gap: 12, margin: '8px 0' }}>
      <strong>Tables in this question</strong>
      {tables.map((table, tableIndex) => (
        <div key={tableIndex} style={{ display: 'grid', gap: 6 }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse' }}>
              <tbody>
                {table.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, cellIndex) => (
                      <td key={cellIndex} style={{ border: '1px solid rgba(128,128,128,0.55)', padding: 2 }}>
                        <input value={cell} maxLength={300} onChange={(event) => setCell(tableIndex, rowIndex, cellIndex, event.target.value)} style={{ width: 110, boxSizing: 'border-box' }} aria-label={`Row ${rowIndex + 1}, column ${cellIndex + 1}`} />
                      </td>
                    ))}
                    <td style={{ padding: '0 4px' }}><button className="cx-btn" type="button" onClick={() => removeRow(tableIndex, rowIndex)} aria-label={`Delete row ${rowIndex + 1}`}>Delete row</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button className="cx-btn pqi-delete-button" type="button" style={{ width: 'fit-content' }} onClick={() => onChange(tables.filter((_table, t) => t !== tableIndex))}>Remove this table</button>
        </div>
      ))}
    </div>
  )
}
