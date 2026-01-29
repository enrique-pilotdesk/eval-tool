import Select from '../components/Select';

export default function PalettePage() {
  return (
    <>
      <header className="page-header">
        <h1 className="page-title">Design System</h1>
      </header>
      <div className="page-content palette-page">
        {/* Colors */}
        <section className="palette-section">
          <h2 className="palette-section-title">Colors</h2>
          <div className="color-grid">
            <div className="color-swatch">
              <div className="color-preview" style={{ backgroundColor: 'var(--bg-primary)' }} />
              <span className="color-label">bg-primary</span>
            </div>
            <div className="color-swatch">
              <div className="color-preview" style={{ backgroundColor: 'var(--bg-secondary)' }} />
              <span className="color-label">bg-secondary</span>
            </div>
            <div className="color-swatch">
              <div className="color-preview" style={{ backgroundColor: 'var(--bg-tertiary)' }} />
              <span className="color-label">bg-tertiary</span>
            </div>
            <div className="color-swatch">
              <div className="color-preview" style={{ backgroundColor: 'var(--bg-card)' }} />
              <span className="color-label">bg-card</span>
            </div>
            <div className="color-swatch">
              <div className="color-preview" style={{ backgroundColor: 'var(--accent-color)' }} />
              <span className="color-label">accent</span>
            </div>
            <div className="color-swatch">
              <div className="color-preview" style={{ backgroundColor: 'var(--accent-hover)' }} />
              <span className="color-label">accent-hover</span>
            </div>
            <div className="color-swatch">
              <div className="color-preview" style={{ backgroundColor: 'var(--success-color)' }} />
              <span className="color-label">success</span>
            </div>
            <div className="color-swatch">
              <div className="color-preview" style={{ backgroundColor: 'var(--warning-color)' }} />
              <span className="color-label">warning</span>
            </div>
            <div className="color-swatch">
              <div className="color-preview" style={{ backgroundColor: 'var(--error-color)' }} />
              <span className="color-label">error</span>
            </div>
            <div className="color-swatch">
              <div className="color-preview" style={{ backgroundColor: 'var(--border-color)' }} />
              <span className="color-label">border</span>
            </div>
          </div>
        </section>

        {/* Typography */}
        <section className="palette-section">
          <h2 className="palette-section-title">Typography</h2>
          <div className="typography-grid">
            <div className="typography-item">
              <span style={{ color: 'var(--text-primary)' }}>Text Primary</span>
              <code>--text-primary</code>
            </div>
            <div className="typography-item">
              <span style={{ color: 'var(--text-secondary)' }}>Text Secondary</span>
              <code>--text-secondary</code>
            </div>
            <div className="typography-item">
              <span style={{ color: 'var(--text-muted)' }}>Text Muted</span>
              <code>--text-muted</code>
            </div>
          </div>
        </section>

        {/* Buttons */}
        <section className="palette-section">
          <h2 className="palette-section-title">Buttons</h2>
          <div className="button-grid">
            <div className="button-group">
              <span className="button-group-label">Primary</span>
              <div className="button-row">
                <button className="btn btn-primary">Default</button>
                <button className="btn btn-primary" disabled>Disabled</button>
              </div>
            </div>
            <div className="button-group">
              <span className="button-group-label">Secondary</span>
              <div className="button-row">
                <button className="btn btn-secondary">Default</button>
                <button className="btn btn-secondary" disabled>Disabled</button>
              </div>
            </div>
            <div className="button-group">
              <span className="button-group-label">Danger</span>
              <div className="button-row">
                <button className="btn btn-danger">Default</button>
                <button className="btn btn-danger" disabled>Disabled</button>
              </div>
            </div>
            <div className="button-group">
              <span className="button-group-label">Warning</span>
              <div className="button-row">
                <button className="btn btn-warning">Default</button>
                <button className="btn btn-warning" disabled>Disabled</button>
              </div>
            </div>
          </div>
        </section>

        {/* Badges */}
        <section className="palette-section">
          <h2 className="palette-section-title">Badges</h2>
          <div className="badge-grid">
            <span className="badge badge-neutral">Neutral</span>
            <span className="badge badge-success">Success</span>
            <span className="badge badge-warning">Warning</span>
            <span className="badge badge-error">Error</span>
          </div>
        </section>

        {/* Form Elements */}
        <section className="palette-section">
          <h2 className="palette-section-title">Form Elements</h2>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Text Input</label>
              <input type="text" className="form-input" placeholder="Placeholder text" />
            </div>
            <div className="form-group">
              <label className="form-label">Disabled Input</label>
              <input type="text" className="form-input" placeholder="Disabled" disabled />
            </div>
            <div className="form-group">
              <label className="form-label">Select</label>
              <Select>
                <option>Option 1</option>
                <option>Option 2</option>
                <option>Option 3</option>
              </Select>
            </div>
            <div className="form-group">
              <label className="form-label">Disabled Select</label>
              <Select disabled>
                <option>Disabled</option>
              </Select>
            </div>
            <div className="form-group">
              <label className="form-label">Textarea</label>
              <textarea className="form-textarea" placeholder="Enter text..." rows={3} />
            </div>
          </div>
        </section>

        {/* Cards */}
        <section className="palette-section">
          <h2 className="palette-section-title">Cards</h2>
          <div className="card-grid">
            <div className="card">
              <h3 className="card-title">Card Title</h3>
              <p className="card-description">This is a basic card with some description text.</p>
            </div>
            <div className="card">
              <h3 className="card-title">Card with Content</h3>
              <p className="card-description">Cards can contain any content.</p>
              <div style={{ marginTop: '12px' }}>
                <button className="btn btn-primary">Action</button>
              </div>
            </div>
          </div>
        </section>

        {/* List Items */}
        <section className="palette-section">
          <h2 className="palette-section-title">List Items</h2>
          <div className="list" style={{ maxWidth: '500px' }}>
            <div className="list-item">
              <div className="list-item-content">
                <div className="list-item-title">List Item Title</div>
                <div className="list-item-subtitle">Subtitle text here</div>
              </div>
              <span className="badge badge-success">Active</span>
            </div>
            <div className="list-item">
              <div className="list-item-content">
                <div className="list-item-title">Another Item</div>
                <div className="list-item-subtitle">More description</div>
              </div>
              <span className="badge badge-neutral">Pending</span>
            </div>
            <div className="list-item">
              <div className="list-item-content">
                <div className="list-item-title">Third Item</div>
                <div className="list-item-subtitle">With error state</div>
              </div>
              <span className="badge badge-error">Failed</span>
            </div>
          </div>
        </section>

        {/* Nav Items */}
        <section className="palette-section">
          <h2 className="palette-section-title">Navigation States</h2>
          <div className="nav-preview">
            <div className="nav-item">Inactive Item</div>
            <div className="nav-item active">Active Item</div>
            <div className="nav-item">Another Inactive</div>
          </div>
        </section>
      </div>
    </>
  );
}
