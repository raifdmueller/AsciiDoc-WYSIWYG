# ARCH-13: cross-checks the classifier and the inline reader with Ruby Asciidoctor. Reads the JSON of
# scripts/ruby-oracle.ts from stdin; every paragraph listed must be a top-level Asciidoctor paragraph
# with the same lines. Writes each paragraph's HTML, or why it is none, as JSON for
# scripts/ruby-oracle-compare.ts, which compares the runs.
require 'json'
require 'logger'
gem 'asciidoctor', ENV.fetch('ASCIIDOCTOR_VERSION', '>= 2.0')
require 'asciidoctor'

Asciidoctor::LoggerManager.logger = Logger.new(IO::NULL)
TOP_LEVEL = %i[document preamble section].freeze

def alone(lines)
  blocks = Asciidoctor.load(lines.join("\n"), safe: :safe).blocks
  blocks.size == 1 && blocks[0].context == :paragraph ? blocks[0].content : nil
end

results = []
JSON.parse($stdin.read).each do |file|
  doc = Asciidoctor.load(file['source'], safe: :safe, sourcemap: true)
  found = doc.find_by(context: :paragraph).to_h { |p| [p.lineno, p] }
  file['paragraphs'].each do |expected|
    p = found[expected['line']]
    why =
      if p.nil? then 'no Asciidoctor paragraph on this line'
      elsif !TOP_LEVEL.include?(p.parent.context) then "inside #{p.parent.context}"
      elsif p.lines.map(&:rstrip) != expected['lines'] then "lines differ: #{p.lines.inspect}"
      end
    html = why ? nil : (expected['alone'] ? alone(expected['alone']) : p.content)
    why ||= 'placeholders change the block' if html.nil?
    results << { where: "#{file['name']}:#{expected['line']}", why: why, html: html,
                 expected: expected['expected'] }
  end
end
puts JSON.generate({ version: Asciidoctor::VERSION, results: results })
