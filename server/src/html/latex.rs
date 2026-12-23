use katex::{Opts, OptsBuilder, render_with_opts};
use std::collections::BTreeSet;
use std::error::Error;
use std::fmt::Debug;
use std::sync::Arc;

use derivative::Derivative;

pub trait HTMLLatexExport: Debug {
    /// Convert string to latex
    fn export(&self, input: &str) -> Result<String, Box<dyn Error>>;

    /// Convert string to latex for display mode
    fn export_display(
        &self,
        input: &str,
    ) -> Result<String, Box<dyn Error>>;

    /// Add Declare Math Operators
    fn add_dmos(
        &self,
        dmos: &mut dyn Iterator<Item = String>,
    ) -> Result<Arc<dyn HTMLLatexExport + Send + Sync>, Box<dyn Error>>;
}

/// The rendered formulas, shared by all exporters that derive from
/// the same options (see add_dmos).
///
/// The key consists of the mode, the DMOs, and the input. The other
/// options are the same for all of these exporters.
type FormulaCache = Arc<dashmap::DashMap<String, String>>;

/// This structure encodes all data necessary for using the katex
/// (server-side) exporter.
#[derive(Derivative)]
#[derivative(Debug)]
pub struct KatexHTMLExport {
    /// This is the builder from which to derive the built options or
    /// to create new options with added DMOs.
    #[derivative(Debug = "ignore")]
    options_builder: OptsBuilder,
    options: Opts,
    options_display: Opts,
    /// The DMOs that were added to the original options. They are
    /// sorted, as their order does not change the result.
    dmos: BTreeSet<String>,
    #[derivative(Debug = "ignore")]
    cache: FormulaCache,
}

impl KatexHTMLExport {
    /// Create a new KatexHTMLExport with the given options builder.
    ///
    /// The options builder should not be configured with display
    /// mode. This is handled automatically.
    pub fn create(
        options_builder: OptsBuilder,
    ) -> Result<Self, Box<dyn Error>> {
        Self::with_cache(
            options_builder,
            BTreeSet::new(),
            FormulaCache::default(),
        )
    }

    fn with_cache(
        options_builder: OptsBuilder,
        dmos: BTreeSet<String>,
        cache: FormulaCache,
    ) -> Result<Self, Box<dyn Error>> {
        let options = options_builder.clone().build()?;
        let options_display =
            options_builder.clone().display_mode(true).build()?;
        Ok(KatexHTMLExport {
            options_builder: options_builder,
            options: options,
            options_display: options_display,
            dmos,
            cache,
        })
    }

    /// Render a formula, or return it from the cache.
    ///
    /// A formula with a syntax error is cached like any other, as
    /// KaTeX renders it as error text (throw_on_error is off, see
    /// base.rs).
    fn render(
        &self,
        input: &str,
        display: bool,
    ) -> Result<String, Box<dyn Error>> {
        let mut key = String::from(if display { "d" } else { "i" });
        for dmo in &self.dmos {
            key.push('\\');
            key.push_str(dmo);
        }
        key.push('\0');
        key.push_str(input);

        if let Some(cached) = self.cache.get(&key) {
            return Ok(cached.value().clone());
        }
        let options = if display {
            &self.options_display
        } else {
            &self.options
        };
        let html = render_with_opts(input, options)?;
        self.cache.insert(key, html.clone());
        Ok(html)
    }
}

impl HTMLLatexExport for KatexHTMLExport {
    // TODO: Allow for the inclusion of Declare Math Operators into an
    // option here to allow for local DMOs.
    fn export(&self, input: &str) -> Result<String, Box<dyn Error>> {
        self.render(input, false)
    }

    fn export_display(
        &self,
        input: &str,
    ) -> Result<String, Box<dyn Error>> {
        self.render(input, true)
    }

    fn add_dmos(
        &self,
        dmos: &mut dyn Iterator<Item = String>,
    ) -> Result<Arc<dyn HTMLLatexExport + Send + Sync>, Box<dyn Error>>
    {
        let mut new_builder = self.options_builder.clone();
        let mut new_dmos = self.dmos.clone();
        for dmo in dmos {
            let key = format!("\\{}", dmo);
            let value = format!("\\operatorname{{{}}}", dmo);
            new_builder = new_builder.add_macro(key, value);
            new_dmos.insert(dmo);
        }

        Ok(Arc::new(KatexHTMLExport::with_cache(
            new_builder,
            new_dmos,
            self.cache.clone(),
        )?))
    }
}

#[cfg(test)]
mod test {
    use super::*;

    use std::collections::HashMap;

    fn default_options() -> KatexHTMLExport {
        KatexHTMLExport::create(katex::Opts::builder()).unwrap()
    }

    fn additional_macro() -> KatexHTMLExport {
        let mut builder = katex::Opts::builder();
        builder.macros(HashMap::from([(
            "\\R".to_owned(),
            "\\mathbb{R}".to_owned(),
        )]));
        KatexHTMLExport::create(builder).unwrap()
    }

    // No tests of the html output itself, as it is the responsibility
    // of the katex crate.

    #[test]
    fn cached_formulas_equal_rendered_ones() {
        let cached = additional_macro();
        for _ in 0..2 {
            assert_eq!(
                cached.export("\\R").unwrap(),
                additional_macro().export("\\R").unwrap()
            );
            assert_eq!(
                cached.export_display("\\R").unwrap(),
                additional_macro().export_display("\\R").unwrap()
            );
        }
        assert_eq!(cached.cache.len(), 2);
    }

    #[test]
    fn dmos_share_the_cache_but_not_the_formulas() {
        let plain = default_options();
        let plain_html = plain.export("\\Foo").unwrap_or_default();
        let dmos = |names: &[&str]| {
            plain
                .add_dmos(&mut names.iter().map(|x| x.to_string()))
                .unwrap()
        };
        let html = dmos(&["Foo", "Bar"]).export("\\Foo").unwrap();
        assert_ne!(html, plain_html);
        let size = plain.cache.len();
        // The same DMOs in another order find the formula.
        assert_eq!(
            dmos(&["Bar", "Foo"]).export("\\Foo").unwrap(),
            html
        );
        assert_eq!(plain.cache.len(), size);
    }
}
