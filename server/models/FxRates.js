import mongoose from 'mongoose';

// Singleton snapshot of the latest fetched FX rates (base USD). Data only —
// the admin-editable configuration (enabled currencies, markup, manual
// overrides) lives in SiteSettings.currencyConfig. Persisted so a restart
// serves converted prices immediately instead of waiting for the first fetch.
const fxRatesSchema = new mongoose.Schema(
  {
    base: { type: String, default: 'USD' },
    // Uppercase ISO code → units per 1 USD, exactly as the API returns them
    rates: { type: Map, of: Number, default: {} },
    fetchedAt: { type: Date, default: null },
    source: { type: String, default: '' },
  },
  { timestamps: true }
);

fxRatesSchema.statics.getSingleton = async function () {
  let doc = await this.findOne();
  if (!doc) doc = await this.create({});
  return doc;
};

export default mongoose.model('FxRates', fxRatesSchema);
